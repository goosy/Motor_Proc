// Interpreter of motor_state.schematex and motor_stateless.schematex.
//
// It runs the state machine for one PLC cycle and gives the expected outputs.
// Used by check_state.js and gen_tester.js. The state machine files may only
// use the syntax described in the header of motor_state.schematex.

// the root of the repository, which holds the state machine and SCL files
const root = new URL('../', import.meta.url);
export const read = name => Deno.readTextFileSync(new URL(name, root));

export const STATES = { UNKNOWN: 0, STOPED: 1, STARTING: 2, RUNNING: 4, STOPPING: 8, START_FAILURE: 16, STOP_FAILURE: 32 };
export const STATELESS_STATES = [STATES.UNKNOWN, STATES.STARTING, STATES.STOPPING];
export const TIMED_STATES = [STATES.STARTING, STATES.STOPPING];
// The Events lines of motor_state.schematex: { names, steps }. names is the
// command inputs in the order of priority; a step is { discard, cond } or
// { keep_first: true }.
function parse_events() {
    const file = 'motor_state.schematex';
    let names = null;
    const steps = [];
    for (const raw of read(file).split('\n')) {
        let m;
        if ((m = raw.match(/^%%\s+events (\w+(?:, \w+)*)$/))) {
            if (names) throw Error(`${file}: more than one events line`);
            names = m[1].split(', ');
        } else if ((m = raw.match(/^%%\s+discard (\w+) \[([^\]]+)\]$/))) {
            steps.push({ discard: m[1], cond: m[2] });
        } else if (/^%%\s+keep first$/.test(raw)) {
            steps.push({ keep_first: true });
        }
    }
    if (!names) throw Error(`${file}: no events line`);
    for (const step of steps) {
        if (step.discard && !names.includes(step.discard)) throw Error(`${file}: discard of an unknown event ${step.discard}`);
    }
    return { names, steps };
}
const EVENTS = parse_events();
export const COMMANDS = EVENTS.names; // in order of priority
// The bit k of a case number is the input INPUTS[k].
export const INPUTS = [
    'run', 'remote', 'enable_run', 'error', ...COMMANDS,
    'was_running', 'overtime', 'emergency', 'run_coil', 'stateless',
];
export const OUTPUTS = ['state', 'run_coil', 'start_coil', 'stop_coil', 'E_stop_coil', 'emergency'];

export const state_name = code => Object.keys(STATES).find(k => STATES[k] === code);

// Every possible start of a cycle: each state with each combination of inputs,
// leaving out the combinations that cannot happen. The order is part of the
// contract with the PLC test, which enumerates the cases the same way.
export function* cases() {
    for (const code of Object.values(STATES)) for (let bits = 0; bits < 1 << INPUTS.length; bits++) {
        const input = { _state: code, bits };
        INPUTS.forEach((name, k) => input[name] = !!(bits >> k & 1));
        if (input.stateless && (input.was_running || !STATELESS_STATES.includes(code))) continue;
        if (input.overtime && !TIMED_STATES.includes(code)) continue;
        yield input;
    }
}

// Each file holds one machine: a composite state with the states inside.
const MACHINE_FILES = ['motor_state.schematex', 'motor_stateless.schematex'];

// The machine that runs a case, by the name of its composite state.
export const machine_name = input => input.stateless ? 'MOTOR_STATELESS' : 'MOTOR_STATE';

// Returns the machines by name, each with its transitions and actions by state.
export function parse_machines() {
    return Object.fromEntries(MACHINE_FILES.map(parse_file));
}

// Returns [name, { transitions, actions }] of the machine in file.
function parse_file(file) {
    const transitions = {}, actions = {};
    let name = null, current = null;
    for (const raw of read(file).split('\n')) {
        const line = raw.replace(/%%.*/, '').trim();
        let m;
        if ((m = line.match(/^state (\w+) \{$/))) {
            if (name === null) name = m[1];
            else current = m[1];
        } else if ((m = line.match(/^(?:entry|do) \/ (.*)$/))) {
            (actions[current] ??= []).push(...m[1].split(',').map(s => s.trim()));
        } else if ((m = line.match(/^(\w+) --> (\w+) : ([^[/]*)(?:\[([^\]]*)\])?\s*(?:\/ (.*))?$/))) {
            (transitions[m[1]] ??= []).push({
                to: m[2],
                events: m[3].split(',').map(s => s.trim()),
                guard: m[4] ? m[4].split('&').map(s => s.trim()) : [],
                actions: m[5] ? m[5].split(',').map(s => s.trim()) : [],
                line,
            });
        } else if (line.includes('-->') && !line.startsWith('[*]')) {
            throw Error(`cannot parse ${file}: ${line}`);
        }
    }
    return [name, { transitions, actions }];
}

// Assignments like "run_coil := TRUE" or "E_stop_coil := emergency".
function assign(target, action) {
    const m = action.match(/^(\w+) := (\w+)$/);
    if (!m) return;
    const [, name, value] = m;
    target[name] = value === 'TRUE' ? true
        : value === 'FALSE' ? false
            : /^\d+$/.test(value) ? Number(value)
                : target[value];
}

// One PLC cycle. Adds the transition taken to the set taken, if given.
// Returns the outputs and restart: whether the timer is restarted.
export function run_machine(machines, input, taken) {
    const machine = machines[machine_name(input)];
    const name = state_name(input._state);
    const signals = { ...input, run_signal: input.run, stop_signal: !input.run, blocked: !input.remote || input.error };
    const value = term => {
        const key = term.trim().replace('!', '');
        if (!(key in signals)) throw Error('undefined signal ' + key);
        return term.trim().startsWith('!') ? !signals[key] : signals[key];
    };
    // the command events, filtered as the Events lines say
    for (const c of COMMANDS) signals[c] = !!input[c];
    for (const step of EVENTS.steps) {
        if (step.keep_first) {
            const first = COMMANDS.find(c => signals[c]);
            for (const c of COMMANDS) signals[c] = c === first;
        } else if (step.cond.split('|').some(alt => alt.split('&').every(value))) {
            signals[step.discard] = false;
        }
    }
    const transition = (machine.transitions[name] ?? []).find(t => t.events.some(value) && t.guard.every(value));
    const output = { run_coil: input.run_coil, emergency: input.emergency, restart: false };
    let to = name;
    if (transition) {
        taken?.add(transition);
        for (const a of transition.actions) assign(output, a);
        to = transition.to;
        output.restart = machine.actions[to].includes('restart_timer');
    }
    for (const a of machine.actions[to]) assign(output, a);
    return output;
}
