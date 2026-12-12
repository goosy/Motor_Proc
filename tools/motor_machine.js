// Interpreter of motor_state.schematex.
//
// It runs the state machine for one PLC cycle and gives the expected outputs.
// Used by check_state.js and gen_tester.js. The state machine file may only
// use the syntax described in its header.

// the root of the repository, which holds the state machine and SCL files
const root = new URL('../', import.meta.url);
export const read = name => Deno.readTextFileSync(new URL(name, root));

export const STATES = { UNKNOWN: 0, STOPED: 1, STARTING: 2, RUNNING: 4, STOPPING: 8, START_FAILURE: 16, STOP_FAILURE: 32 };
export const TIMED_STATES = [STATES.STARTING, STATES.STOPPING];
const FILE = 'motor_state.schematex';

// The assignments of a section (Prologue or Epilogue) of the header of FILE, in
// their order: [{ name, expr }]. The section ends at the next section title.
function parse_section(title) {
    const list = [];
    let inside = false;
    for (const raw of read(FILE).split('\n')) {
        if (/^%% \S/.test(raw)) inside = raw === `%% ${title}`;
        const m = inside && raw.match(/^%%\s+(\w+) := (.+)$/);
        if (m) list.push({ name: m[1], expr: m[2].trim() });
    }
    if (!list.length) throw Error(`${FILE}: no assignments in ${title}`);
    return list;
}
const PROLOGUE = parse_section('Prologue');
const EPILOGUE = parse_section('Epilogue');

export const COMMANDS = ['E_stop_CMD', 'stop_CMD', 'start_CMD'];
// The bit k of a case number is the input INPUTS[k]. was_running stands for the
// retained run_signal, which the first line of the Prologue copies.
export const INPUTS = [
    'run', 'remote', 'enable_run', 'error', ...COMMANDS,
    'was_running', 'overtime', 'emergency', 'run_coil', 'run_wired',
];
// Checked after a cycle: the outputs, the retained signals and the commands,
// which the Epilogue resets.
export const OUTPUTS = [
    'state', 'run_coil', 'start_coil', 'stop_coil', 'E_stop_coil', 'emergency',
    'run_signal', 'stop_signal', ...COMMANDS,
];

export const state_name = code => Object.keys(STATES).find(k => STATES[k] === code);

// Every possible start of a cycle: each state with each combination of inputs,
// leaving out the combinations that cannot happen. The order is part of the
// contract with the PLC test, which enumerates the cases the same way.
export function* cases() {
    for (const code of Object.values(STATES)) for (let bits = 0; bits < 1 << INPUTS.length; bits++) {
        const input = { _state: code, bits };
        INPUTS.forEach((name, k) => input[name] = !!(bits >> k & 1));
        if (input.overtime && !TIMED_STATES.includes(code)) continue;
        yield input;
    }
}

// Returns the machines by name, each with its transitions and actions by state.
// FILE holds one machine: a composite state with the states inside.
export function parse_machines() {
    return Object.fromEntries([parse_file(FILE)]);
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
// Returns the variables after the cycle (OUTPUTS among them) and restart:
// whether the timer is restarted.
export function run_machine(machines, input, taken) {
    const [machine] = Object.values(machines);
    const name = state_name(input._state);
    // the retained run_signal and stop_signal: the run feedback of the previous cycle
    const v = {
        ...input, run_signal: input.was_running,
        stop_signal: !input.was_running && input.run_wired, restart: false,
    };
    const value = term => {
        term = term.trim();
        const key = term.replace('!', '');
        const x = key === 'TRUE' ? true : key === 'FALSE' ? false : v[key];
        if (x === undefined) throw Error('undefined name ' + key);
        return term.startsWith('!') ? !x : x;
    };
    // ! before &, & before |
    const evaluate = expr => expr.split('|').some(alt => alt.split('&').every(value));
    for (const { name, expr } of PROLOGUE) v[name] = evaluate(expr);
    const transition = (machine.transitions[name] ?? []).find(t => t.events.some(value) && t.guard.every(value));
    let to = name;
    if (transition) {
        taken?.add(transition);
        for (const a of transition.actions) assign(v, a);
        to = transition.to;
        v.restart = machine.actions[to].includes('restart_timer');
    }
    for (const a of machine.actions[to]) assign(v, a);
    for (const { name, expr } of EPILOGUE) v[name] = evaluate(expr);
    return v;
}
