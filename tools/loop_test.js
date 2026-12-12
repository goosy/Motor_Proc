// The closed-loop test of Motor_Proc: the scenarios and the SCL text.
//
// Used by gen_tester.js, which writes s7pro/Motor_Loop_Test(*).scl. The design
// of the test is written into the header of the generated SCL (see header()),
// so that it can be read where the test runs.

import { STATES } from './motor_machine.js';

// ---- parameters ----

const START_TIME = 1000;     // start_time of the emulator (ms)
const STOP_TIME = 1000;      // stop_time of the emulator (ms)
const OVER_TIME = 3000;      // over_time of Motor_Proc (ms), longer than a start or stop
const MOVE_TIMEOUT = 10000;  // time limit of a step that waits for a condition (ms)
const SETUP_TIMEOUT = 2000;  // time limit of the setup step (ms)

// ---- scenarios ----
//
// A scenario runs with every wiring of wires (the mode of the emulator,
// 1 = WIRE_RUN, 2 = WIRE_PULSE). It starts with a setup step, generated from
// setup:
//   emlt   values of the emulator instance; defaults: running, starting,
//          stopping and error FALSE, ENStart ENStop ENEStop ENRun remote TRUE,
//          start_time START_TIME, stop_time STOP_TIME, mode the wiring
//   proc   values of the Motor_Proc instance; defaults: enable_run TRUE,
//          run_wired TRUE, over_time OVER_TIME
//   start  the state Motor_Proc settles in after a restart (default STOPED)
// The setup writes the values, restarts Motor_Proc (_state UNKNOWN, emergency
// FALSE, run_coil TRUE if the motor runs, else FALSE) and waits for start.
//
// Each step then has:
//   note   what the step does, for the comments
//   cmd    a command to give: E_stop, stop or start, or a list of them given
//          in the same cycle
//   emlt, proc  values to write into the instances, before the cycle
//   until  the condition that ends the step, or
//   wait   a time (ms) that ends the step
//   timeout  time limit of until (default MOVE_TIMEOUT); running out fails the step
//   seen   a condition that must hold in at least one cycle of the step
//   never  a condition that must not hold in any cycle of the step
//   check  a condition that must hold when the step ends
// A condition is an object: name: value for a value of Motor_Proc (emlt.name
// for one of the emulator), with a state name for state and TRUE or FALSE for
// a BOOL.

const COILS_OFF = { run_coil: false, start_coil: false, stop_coil: false, E_stop_coil: false };
const RUNNING = { emlt: { running: true }, start: 'RUNNING' };

export const SCENARIOS = [
    {
        title: 'a restart with the motor stopped settles in STOPED',
        steps: [{
            note: 'stay still', wait: 1000,
            check: { state: 'STOPED', ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'a restart with the motor running settles in RUNNING',
        setup: RUNNING,
        steps: [{
            note: 'stay still', wait: 2000,
            check: { state: 'RUNNING', run_coil: true, start_coil: false, stop_coil: false, 'emlt.running': true },
        }],
    },
    {
        title: 'start, the motor keeps running',
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'RUNNING' }, seen: { state: 'STARTING' },
            never: { run_coil: false },
            check: { run_coil: true, start_coil: false, stop_coil: false, 'emlt.running': true },
        }, {
            note: 'the motor keeps running', wait: 2000,
            check: { state: 'RUNNING', run_coil: true, 'emlt.running': true },
        }],
    },
    {
        title: 'stop from RUNNING',
        setup: RUNNING,
        steps: [{
            note: 'stop_CMD', cmd: 'stop', until: { state: 'STOPED' }, seen: { state: 'STOPPING' },
            never: { run_coil: true },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'emergency stop from RUNNING',
        setup: RUNNING,
        steps: [{
            note: 'E_stop_CMD', cmd: 'E_stop', until: { state: 'STOPED' }, seen: { E_stop_coil: true },
            never: { run_coil: true },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'local mode: commands refused, a local start and stop are followed without STARTING or STOPPING',
        steps: [{
            note: 'the emulator goes local, start_CMD', emlt: { remote: false }, cmd: 'start', wait: 2000,
            never: { state: 'STARTING' },
            check: { state: 'STOPED', ...COILS_OFF, 'emlt.running': false },
        }, {
            note: 'a local start', emlt: { running: true }, until: { state: 'RUNNING' }, timeout: 1000,
            never: { state: 'STARTING' },
            check: { run_coil: true, start_coil: false, stop_coil: false },
        }, {
            note: 'stop_CMD', cmd: 'stop', wait: 2000,
            never: { state: 'STOPPING' },
            check: { state: 'RUNNING', run_coil: true, 'emlt.running': true },
        }, {
            note: 'a local stop', emlt: { running: false }, until: { state: 'STOPED' }, timeout: 1000,
            never: { state: 'STOPPING' },
            check: { ...COILS_OFF },
        }],
    },
    {
        title: 'emergency stop in local mode',
        setup: RUNNING,
        steps: [{
            note: 'the emulator goes local', emlt: { remote: false }, wait: 1000,
            check: { state: 'RUNNING', 'emlt.running': true },
        }, {
            note: 'E_stop_CMD', cmd: 'E_stop', until: { state: 'STOPED' }, seen: { E_stop_coil: true },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'emergency stop in local mode without an emergency stop circuit: STOP_FAILURE, which stays',
        setup: { emlt: { running: true, ENEStop: false }, start: 'RUNNING' },
        steps: [{
            note: 'the emulator goes local', emlt: { remote: false }, wait: 1000,
            check: { state: 'RUNNING', 'emlt.running': true },
        }, {
            note: 'E_stop_CMD', cmd: 'E_stop', until: { state: 'STOP_FAILURE' }, seen: { E_stop_coil: true },
            check: { ...COILS_OFF, 'emlt.running': true },
        }, {
            note: 'the motor keeps running locally', wait: 2000,
            check: { state: 'STOP_FAILURE', ...COILS_OFF, 'emlt.running': true },
        }],
    },
    {
        title: 'without enable_run a start is refused',
        setup: { proc: { enable_run: false } },
        steps: [{
            note: 'start_CMD', cmd: 'start', wait: 2000, never: { state: 'STARTING' },
            check: { state: 'STOPED', ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'the start circuit does not act: START_FAILURE',
        setup: { emlt: { ENStart: false } },
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'START_FAILURE' }, seen: { state: 'STARTING' },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'the stop circuit does not act (welded contactor): STOP_FAILURE',
        setup: { emlt: { running: true, ENStop: false }, start: 'RUNNING' },
        steps: [{
            note: 'stop_CMD', cmd: 'stop', until: { state: 'STOP_FAILURE' }, seen: { state: 'STOPPING' },
            check: { ...COILS_OFF, 'emlt.running': true },
        }],
    },
    {
        title: 'a motor error while running: the motor stops itself, starts are refused',
        setup: RUNNING,
        steps: [{
            note: 'the emulator reports an error', emlt: { error: true }, until: { state: 'STOPED' },
            never: { state: 'STOPPING' },
            check: { ...COILS_OFF, 'emlt.running': false },
        }, {
            note: 'start_CMD', cmd: 'start', wait: 2000, never: { state: 'STARTING' },
            check: { state: 'STOPED', ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'the run feedback is lost while running: run_coil drops and stops the motor',
        wires: [1],
        setup: RUNNING,
        steps: [{
            note: 'the feedback is lost', emlt: { ENRun: false }, until: { state: 'STOPED' }, timeout: 1000,
            check: { ...COILS_OFF },
        }, {
            note: 'run_coil FALSE stops the motor', wait: 2000,
            check: { state: 'STOPED', 'emlt.running': false },
        }],
    },
    {
        title: 'the run feedback is lost while running: an emergency stop still stops the motor',
        wires: [2],
        setup: RUNNING,
        steps: [{
            note: 'the feedback is lost', emlt: { ENRun: false }, until: { state: 'STOPED' }, timeout: 1000,
            check: { ...COILS_OFF, 'emlt.running': true },
        }, {
            note: 'E_stop_CMD: the stop signals last until over_time', cmd: 'E_stop', until: { state: 'STOPED' },
            seen: { E_stop_coil: true },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'stop while starting',
        setup: { emlt: { start_time: 2000 } },
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'STARTING' }, timeout: 1000,
        }, {
            note: 'stop_CMD', cmd: 'stop', until: { state: 'STOPED' }, seen: { state: 'STOPPING' },
            never: { state: 'RUNNING' },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'start while stopping: the last command decides',
        setup: { emlt: { running: true, stop_time: 2000 }, start: 'RUNNING' },
        steps: [{
            note: 'stop_CMD', cmd: 'stop', until: { state: 'STOPPING' }, timeout: 1000,
        }, {
            note: 'start_CMD', cmd: 'start', until: { state: 'RUNNING' }, seen: { state: 'STARTING' },
            never: { state: 'STOPED' },
            check: { run_coil: true, start_coil: false, stop_coil: false, 'emlt.running': true },
        }],
    },
    {
        title: 'a start is refused during an emergency stop',
        setup: { emlt: { running: true, stop_time: 2000 }, start: 'RUNNING' },
        steps: [{
            note: 'E_stop_CMD', cmd: 'E_stop', until: { state: 'STOPPING' }, timeout: 1000,
        }, {
            note: 'start_CMD', cmd: 'start', wait: 500, never: { state: 'STARTING' },
            check: { state: 'STOPPING', E_stop_coil: true },
        }, {
            note: 'the stop ends', until: { state: 'STOPED' },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'a stop and a start in the same cycle do not start the motor',
        steps: [{
            note: 'stop_CMD and start_CMD', cmd: ['stop', 'start'], wait: 2000, never: { state: 'STARTING' },
            check: { state: 'STOPED', ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'local mode while starting, the motor not started: STOPED at once',
        setup: { emlt: { ENStart: false } },
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'STARTING' }, timeout: 1000,
        }, {
            note: 'the emulator goes local', emlt: { remote: false }, until: { state: 'STOPED' }, timeout: 1000,
            never: { state: 'START_FAILURE' },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
    {
        title: 'local mode while starting, the motor started locally: RUNNING',
        setup: { emlt: { ENStart: false } },
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'STARTING' }, timeout: 1000,
        }, {
            note: 'the emulator goes local, a local start', emlt: { remote: false, running: true },
            until: { state: 'RUNNING' }, timeout: 1000,
            check: { run_coil: true, start_coil: false, stop_coil: false },
        }],
    },
    {
        title: 'local mode while stopping, the motor still running: RUNNING',
        setup: { emlt: { running: true, ENStop: false }, start: 'RUNNING' },
        steps: [{
            note: 'stop_CMD', cmd: 'stop', until: { state: 'STOPPING' }, timeout: 1000,
        }, {
            note: 'the emulator goes local', emlt: { remote: false }, until: { state: 'RUNNING' }, timeout: 1000,
            never: { state: 'STOP_FAILURE' },
            check: { run_coil: true, stop_coil: false, 'emlt.running': true },
        }],
    },
    {
        title: 'remote mode, the motor started from outside: RUNNING without STARTING',
        steps: [{
            note: 'the motor starts from outside', emlt: { running: true }, until: { state: 'RUNNING' }, timeout: 1000,
            never: { state: 'STARTING' },
            check: { run_coil: true, start_coil: false },
        }, {
            note: 'the motor keeps running', wait: 2000,
            check: { state: 'RUNNING', 'emlt.running': true },
        }],
    },
    {
        title: 'remote mode, the motor stopped from outside: STOPED without STOPPING',
        wires: [2],
        setup: RUNNING,
        steps: [{
            note: 'the motor stops from outside', emlt: { running: false }, until: { state: 'STOPED' }, timeout: 1000,
            never: { state: 'STOPPING' },
            check: { ...COILS_OFF },
        }],
    },
    {
        title: 'after START_FAILURE the motor starts from outside: RUNNING',
        setup: { emlt: { ENStart: false } },
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'START_FAILURE' },
        }, {
            note: 'the motor starts from outside', emlt: { running: true }, until: { state: 'RUNNING' }, timeout: 1000,
            check: { run_coil: true },
        }],
    },
    {
        title: 'after STOP_FAILURE the motor stops from outside: STOPED',
        setup: { emlt: { running: true, ENStop: false }, start: 'RUNNING' },
        steps: [{
            note: 'stop_CMD', cmd: 'stop', until: { state: 'STOP_FAILURE' },
        }, {
            note: 'the motor stops from outside', emlt: { running: false }, until: { state: 'STOPED' }, timeout: 1000,
            check: { ...COILS_OFF },
        }, {
            note: 'the motor stays stopped', wait: 2000,
            check: { state: 'STOPED', 'emlt.running': false },
        }],
    },
    {
        title: 'a motor without run feedback (run_wired FALSE): start and stop end in UNKNOWN',
        setup: { proc: { run_wired: false }, start: 'UNKNOWN' },
        steps: [{
            note: 'start_CMD', cmd: 'start', until: { state: 'UNKNOWN' }, seen: { state: 'STARTING' },
            check: { run_coil: true, start_coil: false, 'emlt.running': true },
        }, {
            note: 'stop_CMD', cmd: 'stop', until: { state: 'UNKNOWN' }, seen: { state: 'STOPPING' },
            check: { ...COILS_OFF, 'emlt.running': false },
        }],
    },
];

// The runs: every scenario with every wiring, numbered from 1, and the steps of
// all runs in one list, the setup step first in each run.
export const WIRE_NAMES = { 1: 'WIRE_RUN', 2: 'WIRE_PULSE' };
export const RUNS = SCENARIOS.flatMap(s => (s.wires ?? [1, 2]).map(wire => ({ ...s, wire })));
RUNS.forEach((r, i) => r.no = i + 1);

function setup_step(run) {
    const setup = run.setup ?? {};
    return {
        note: `setup: ${WIRE_NAMES[run.wire]}, restart, wait for ${setup.start ?? 'STOPED'}`,
        setup: true,
        emlt: {
            running: false, starting: false, stopping: false, error: false,
            ENStart: true, ENStop: true, ENEStop: true, ENRun: true, remote: true,
            start_time: START_TIME, stop_time: STOP_TIME, mode: run.wire, ...setup.emlt,
        },
        proc: {
            enable_run: true, run_wired: true, over_time: OVER_TIME, ...setup.proc,
            // a restart keeps run_coil: TRUE for a running motor, which WIRE_RUN
            // would stop otherwise
            _state: STATES.UNKNOWN, run_coil: !!setup.emlt?.running, emergency: false,
        },
        until: { state: setup.start ?? 'STOPED' },
        timeout: SETUP_TIMEOUT,
    };
}

export const STEPS = RUNS.flatMap(run => [setup_step(run), ...run.steps]
    .map((step, sub) => ({ ...step, run, sub })));
STEPS.forEach((step, i) => {
    step.index = i;
    step.last = i + 1 === STEPS.length || STEPS[i + 1].run !== step.run;
});
const next_run_step = step => STEPS.findIndex(s => s.run.no === step.run.no + 1) === -1
    ? STEPS.length : STEPS.findIndex(s => s.run.no === step.run.no + 1);
export const step_commands = step => step.cmd === undefined ? [] : [step.cmd].flat();

// ---- SCL text ----

const COMMANDS = ['E_stop', 'stop', 'start'];

export function loop_source(platform, title, symbols) {
    const portal = platform === 'portal';
    const L = name => portal ? `#${name}` : name;
    const word = w => portal ? `16#${w.toString(16).toUpperCase().padStart(4, '0')}` : `W#16#${w.toString(16).toUpperCase()}`;
    const R = '"Motor_Loop_Result"';
    const P = '"Motor_Loop_Inst"';
    const E = '"Motor_Loop_EMLT"';
    const else_ = portal ? '    ELSE' : '    ELSE:';

    const literal = (name, v) => typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE')
        : name === 'mode' ? word(v) : String(v);
    const target = key => key.startsWith('emlt.') ? `${E}.${key.slice(5)}` : `${P}.${key}`;
    const condition = c => Object.entries(c).map(([key, v]) => {
        const t = target(key);
        if (key === 'state') return `${t} = ${STATES[v]}`;
        return v ? t : `NOT ${t}`;
    }).join(' AND ') || 'TRUE';
    const wrap = (text, indent) => {
        // break a long condition after AND
        const parts = text.split(' AND ');
        const lines = [];
        let line = '';
        for (const p of parts) {
            const next = line ? `${line} AND ${p}` : p;
            if (next.length > 90 && line) { lines.push(line); line = `AND ${p}`; } else line = next;
        }
        lines.push(line);
        return lines.join(`\n${indent}`);
    };

    // entry actions
    const entry_branches = STEPS.map(step => {
        const lines = [`    ${step.index}: // run ${step.run.no}, step ${step.sub}: ${step.note}`];
        for (const [name, v] of Object.entries(step.emlt ?? {})) lines.push(`      ${E}.${name} := ${literal(name, v)};`);
        for (const [name, v] of Object.entries(step.proc ?? {})) lines.push(`      ${P}.${name} := ${literal(name, v)};`);
        if (step.setup) lines.push(`      ${COMMANDS.map(c => `${R}.${c}_CMD := FALSE;`).join(' ')}`);
        for (const c of step_commands(step)) lines.push(`      ${R}.${c}_CMD := TRUE;`);
        // a step without entry actions has no branch: Step 7 refuses an empty one
        return lines.length > 1 ? lines.join('\n') : null;
    }).filter(Boolean).join('\n');

    // step conditions
    const step_branches = STEPS.map(step => {
        const lines = [`    ${step.index}: // run ${step.run.no}, step ${step.sub}`];
        lines.push(`      ${L('run')} := ${step.run.no};`);
        lines.push(`      ${L('sub')} := ${step.sub};`);
        lines.push(`      ${L('skip')} := ${next_run_step(step)};`);
        lines.push(`      ${L('last')} := ${step.last ? 'TRUE' : 'FALSE'};`);
        if (step.wait !== undefined) {
            lines.push(`      ${L('time_limit')} := ${step.wait};`);
            lines.push(`      ${L('reached')} := ${L('elapsed')} >= ${step.wait};`);
        } else {
            lines.push(`      ${L('time_limit')} := ${step.timeout ?? MOVE_TIMEOUT};`);
            lines.push(`      ${L('reached')} := ${wrap(condition(step.until), '        ')};`);
        }
        if (step.seen) lines.push(`      IF ${wrap(condition(step.seen), '        ')} THEN\n        ${R}.seen := TRUE;\n      END_IF;`);
        else lines.push(`      ${R}.seen := TRUE;`);
        if (step.never) lines.push(`      IF ${wrap(condition(step.never), '        ')} THEN\n        ${R}.never := TRUE;\n      END_IF;`);
        lines.push(`      ${L('check_ok')} := ${wrap(condition(step.check ?? {}), '        ')};`);
        return lines.join('\n');
    }).join('\n');

    const result_fields = [
        ['restart', 'BOOL', 'set to TRUE to run the test again'],
        ['in_progress', 'BOOL', 'the test is running'],
        ['done', 'BOOL', 'all runs have ended'],
        ['all_passed', 'BOOL', 'done, and every run passed'],
        ['entered', 'BOOL', 'the entry actions of the current step are done'],
        ['seen', 'BOOL', 'the seen condition of the current step held in a cycle'],
        ['never', 'BOOL', 'the never condition of the current step held in a cycle'],
        ['E_stop_CMD', 'BOOL', 'commands of Motor_Proc'],
        ['stop_CMD', 'BOOL', ''],
        ['start_CMD', 'BOOL', ''],
        ['first_feedback', 'BOOL', 'run feedback when the first failure happened'],
        ['step', 'INT', 'current step, counted over all runs'],
        ['passed_count', 'INT', 'runs passed'],
        ['fail_count', 'INT', 'runs failed'],
        ['first_run', 'INT', 'the first failed run, 0 for none'],
        ['first_step', 'INT', 'its failed step, 0 is the setup'],
        ['first_outcome', 'INT', 'how it failed: 2 time limit, 3 condition'],
        ['first_state', 'INT', 'state of Motor_Proc when it failed'],
        ['outcome', `ARRAY[1..${RUNS.length}] OF INT`, 'per run: 0 not run, 1 passed, 2 time limit, 3 condition'],
        portal ? ['step_timer', 'TON_TIME', 'time since the current step began']
            : ['step_start', 'DINT', 'TIME_TCK when the current step began (ms)'],
    ];
    const ptype = t => ({ INT: 'Int', DINT: 'DInt', BOOL: 'Bool' })[t]
        ?? t.replace('ARRAY', 'Array').replace(' OF INT', ' of Int');
    const result_decl = result_fields.map(([n, t, c]) => portal
        ? `      ${`${n} : ${ptype(t)};`.padEnd(38)}${c ? `// ${c}` : ''}`.trimEnd()
        : `  ${`${n} : ${t};`.padEnd(38)}${c ? `// ${c}` : ''}`.trimEnd()).join('\n');

    const temps = [
        ['elapsed', 'DINT', 'time since the current step began (ms)'],
        ['time_limit', 'DINT', 'time limit or wait of the current step (ms)'],
        ['run', 'INT', 'run of the current step'],
        ['sub', 'INT', 'number of the current step within its run'],
        ['skip', 'INT', 'first step of the next run'],
        ['reached', 'BOOL', 'the step ends: until holds, or wait has elapsed'],
        ['check_ok', 'BOOL', 'the check condition holds'],
        ['last', 'BOOL', 'the current step is the last one of its run'],
        ['outcome', 'INT', '1 passed, 2 time limit, 3 condition'],
    ];
    const temp_decl = temps.map(([n, t, c]) => portal
        ? `      ${`${n} : ${ptype(t)};`.padEnd(30)}// ${c}`
        : `  ${`${n} : ${t};`.padEnd(30)}// ${c}`).join('\n');

    const result_db = portal
        ? `DATA_BLOCK "Motor_Loop_Result"
TITLE = Motor_Proc closed-loop test result
{ S7_Optimized_Access := 'TRUE' }
AUTHOR : Goosy
FAMILY : GooLib
VERSION : 0.1
NON_RETAIN
   VAR
${result_decl}
   END_VAR

BEGIN

END_DATA_BLOCK`
        : `DATA_BLOCK "Motor_Loop_Result"
TITLE = 'Motor_Proc closed-loop test result'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
${result_decl}
END_STRUCT
BEGIN
END_DATA_BLOCK`;
    const inst_db = (name, fb) => portal
        ? `DATA_BLOCK "${name}"
{ S7_Optimized_Access := 'FALSE' }
VERSION : 0.1
NON_RETAIN
"${fb}"

BEGIN

END_DATA_BLOCK`
        : `DATA_BLOCK "${name}" "${fb}"
BEGIN
END_DATA_BLOCK`;

    const fc_head = portal
        ? `FUNCTION "Motor_Loop_Tester" : Void
TITLE = Motor_Proc closed-loop test
{ S7_Optimized_Access := 'TRUE' }
AUTHOR : Goosy
FAMILY : GooLib
VERSION : 1.0
   VAR_TEMP
${temp_decl}
   END_VAR

   VAR CONSTANT
      STEP_COUNT : Int := ${STEPS.length};
      RUN_COUNT : Int := ${RUNS.length};
   END_VAR`
        : `FUNCTION "Motor_Loop_Tester" : VOID
TITLE = 'Motor_Proc closed-loop test'
AUTHOR : Goosy
FAMILY : GooLib
VERSION : '1.0'

CONST
  STEP_COUNT := ${STEPS.length};
  RUN_COUNT := ${RUNS.length};
END_CONST

VAR_TEMP
${temp_decl}
END_VAR`;

    const timer_restart = portal
        ? `${R}.step_timer(IN := FALSE, PT := T#1h);\n  ${R}.step_timer(IN := TRUE, PT := T#1h);`
        : `${R}.step_start := TIME_TO_DINT(SFC64());`;
    const timer_read = portal
        ? `${R}.step_timer(IN := TRUE, PT := T#1h);\n  #elapsed := TIME_TO_DINT(${R}.step_timer.ET);`
        : `elapsed := TIME_TO_DINT(SFC64()) - ${R}.step_start;
  IF elapsed < 0 THEN // TIME_TCK wrapped
    elapsed := elapsed + 2147483647;
  END_IF;`;
    const emlt_args = [
        `HRun := ${P}.run_coil, HStart := ${P}.start_coil`,
        `HStop := ${P}.stop_coil, HEStop := ${P}.E_stop_coil`,
    ].join(',\n    ');
    const proc_args = [
        `remote := ${E}.RL, run := ${E}.RUN, error := ${E}.ER`,
        `start_CMD := ${R}.start_CMD, stop_CMD := ${R}.stop_CMD, E_stop_CMD := ${R}.E_stop_CMD`,
    ].join(',\n    ');
    const emlt_call = portal ? `${E}(${emlt_args});` : `"Motor_EMLT".${E}(${emlt_args});`;
    const proc_call = portal ? `${P}(${proc_args});` : `"Motor_Proc".${P}(${proc_args});`;

    return `${header(platform, title, symbols)}
${inst_db('Motor_Loop_Inst', 'Motor_Proc')}

${inst_db('Motor_Loop_EMLT', 'Motor_EMLT')}

${result_db}

${fc_head}

BEGIN
IF ${R}.restart THEN
  ${R}.restart := FALSE;
  ${R}.done := FALSE;
  ${R}.all_passed := FALSE;
  ${R}.entered := FALSE;
  ${R}.step := 0;
  ${R}.passed_count := 0;
  ${R}.fail_count := 0;
  ${R}.first_run := 0;
  ${R}.first_step := 0;
  ${R}.first_outcome := 0;
  ${R}.first_state := 0;
  ${R}.first_feedback := FALSE;
  FOR ${L('run')} := 1 TO ${L('RUN_COUNT')} DO
    ${R}.outcome[${L('run')}] := 0;
  END_FOR;
END_IF;

// entry actions of the step, in its first cycle
IF NOT ${R}.done AND NOT ${R}.entered THEN
  CASE ${R}.step OF
${entry_branches}
  END_CASE;
  ${R}.entered := TRUE;
  ${R}.seen := FALSE;
  ${R}.never := FALSE;
  ${timer_restart}
END_IF;

// the closed loop: the emulator with the outputs of the last cycle, then Motor_Proc
${emlt_call}
${proc_call}

IF NOT ${R}.done THEN
  ${timer_read}
  CASE ${R}.step OF
${step_branches}
${else_}
      ${L('run')} := 0;
      ${L('sub')} := 0;
      ${L('skip')} := ${L('STEP_COUNT')};
      ${L('last')} := TRUE;
      ${L('time_limit')} := 0;
      ${L('reached')} := TRUE;
      ${L('check_ok')} := FALSE;
  END_CASE;

  // the end of the step
  IF ${L('reached')} OR ${L('elapsed')} >= ${L('time_limit')} THEN
    IF NOT ${L('reached')} THEN
      ${L('outcome')} := 2;
    ELSIF ${L('check_ok')} AND ${R}.seen AND NOT ${R}.never THEN
      ${L('outcome')} := 1;
    ELSE
      ${L('outcome')} := 3;
    END_IF;
    ${R}.entered := FALSE;
    IF ${L('outcome')} <> 1 THEN
      IF ${R}.fail_count = 0 THEN
        ${R}.first_run := ${L('run')};
        ${R}.first_step := ${L('sub')};
        ${R}.first_outcome := ${L('outcome')};
        ${R}.first_state := ${P}.state;
        ${R}.first_feedback := ${E}.RUN;
      END_IF;
      IF ${L('run')} >= 1 AND ${L('run')} <= ${L('RUN_COUNT')} THEN
        ${R}.outcome[${L('run')}] := ${L('outcome')};
      END_IF;
      ${R}.fail_count := ${R}.fail_count + 1;
      ${R}.step := ${L('skip')};
    ELSIF ${L('last')} THEN
      ${R}.outcome[${L('run')}] := 1;
      ${R}.passed_count := ${R}.passed_count + 1;
      ${R}.step := ${L('skip')};
    ELSE
      ${R}.step := ${R}.step + 1;
    END_IF;
    IF ${R}.step >= ${L('STEP_COUNT')} THEN
      ${R}.done := TRUE;
      ${R}.all_passed := ${R}.fail_count = 0 AND ${R}.passed_count = ${L('RUN_COUNT')};
    END_IF;
  END_IF;
END_IF;
${R}.in_progress := NOT ${R}.done;
END_FUNCTION
`;
}

// The design of the test, as comments at the head of the SCL.
function header(platform, title, symbols) {
    const portal = platform === 'portal';
    const blocks = portal
        ? `// Before compiling, compile Motor_Proc(portal).scl and Motor_EMLT(portal).scl.
// The blocks are referenced by name and Portal assigns their numbers:
//   Motor_Proc            FB   the block under test
//   Motor_EMLT            FB   the motor emulator
//   Motor_Loop_Tester     FC   this test
//   Motor_Loop_Inst       DB   instance DB of Motor_Proc, used only by this test
//   Motor_Loop_EMLT       DB   instance DB of Motor_EMLT
//   Motor_Loop_Result     DB   the result`
        : `// Before compiling, compile Motor_Proc(${platform}).scl and Motor_EMLT(step7).scl, copy
// SFC 64 TIME_TCK from the Standard Library into the block folder and import
// the symbols of symbols.asc:
//   Motor_Proc            FB ${symbols.motor_proc}   the block under test
//   Motor_EMLT            FB ${symbols.emulator}   the motor emulator
//   Motor_Loop_Tester     FC ${symbols.loop_test}
//   Motor_Loop_Inst       DB ${symbols.loop_inst}   instance DB of Motor_Proc, used only by this test
//   Motor_Loop_EMLT       DB ${symbols.loop_emulator}   instance DB of Motor_EMLT
//   Motor_Loop_Result     DB ${symbols.loop_result}`;
    const runs = RUNS.map(r => `//   ${String(r.no).padStart(2)}  ${WIRE_NAMES[r.wire].padEnd(10)}  ${r.title}`).join('\n');
    const steps = SCENARIOS.map((s, i) => {
        const lines = [`// ${i + 1}. ${s.title}`];
        if (s.wires) lines.push(`//    wiring: ${s.wires.map(w => WIRE_NAMES[w]).join(', ')}`);
        const setup = s.setup ?? {};
        const values = Object.entries({ ...setup.emlt }).map(([k, v]) => `emulator ${k} ${text(v)}`)
            .concat(Object.entries({ ...setup.proc }).map(([k, v]) => `Motor_Proc ${k} ${text(v)}`));
        lines.push(`//    setup: ${values.length ? values.join(', ') + ', ' : ''}start in ${setup.start ?? 'STOPED'}`);
        for (const step of s.steps) {
            const what = [step.note];
            if (step.until) what.push(`until ${describe_text(step.until)}`);
            if (step.wait !== undefined) what.push(`for ${step.wait} ms`);
            if (step.seen) what.push(`seen ${describe_text(step.seen)}`);
            if (step.never) what.push(`never ${describe_text(step.never)}`);
            if (step.check) what.push(`then ${describe_text(step.check)}`);
            lines.push(`//    - ${what.join('; ')}`);
        }
        return lines.join('\n');
    }).join('\n');
    return `// Closed-loop test of Motor_Proc for ${title}.
// Generated by tools/gen_tester.js from tools/loop_test.js.
// Do not edit, generate it again.
//
${blocks}
//
// Call "Motor_Loop_Tester" in OB1. It runs the runs below one after the other,
// about 2 to 4 minutes in all, longer with a longer PLC cycle, then sets
// "Motor_Loop_Result".done. The test passed when all_passed is TRUE.
// outcome[n] tells how run n ended, first_run and the fields after it describe
// the first failure. Set restart to TRUE to run it again.
//
// Purpose
// The test of Motor_Test(*).scl checks every transition of the state machine in
// one cycle, with values written into the instance. This test connects
// Motor_Proc to an emulated motor and checks whole actions over many cycles:
// that the motor starts, keeps running and stops, that an emergency stop works
// in local mode and without run feedback, that Motor_Proc follows a motor
// started or stopped locally or from outside, never entering STARTING or
// STOPPING in local mode, that run_coil stays TRUE in STARTING and FALSE in
// STOPPING whatever the run feedback says, and that it handles the failures it
// can be given.
//
// Wiring
// Every cycle calls the emulator Motor_EMLT with the outputs Motor_Proc gave in
// the last cycle, then Motor_Proc with the outputs of the emulator:
//   Motor_Proc                    Motor_EMLT
//   remote, run, error         <- RL, RUN, ER
//   run_coil, start_coil       -> HRun, HStart
//   stop_coil, E_stop_coil     -> HStop, HEStop
// The commands of Motor_Proc are fields of Motor_Loop_Result. The other inputs
// of both blocks are not given in the calls: the test writes them into the
// instance DBs, where they keep their values.
// The emulator runs as one of two wirings, its mode:
//   WIRE_RUN    run_coil only: the motor runs while HRun is TRUE, without
//               self-holding
//   WIRE_PULSE  start_coil and stop_coil: HStart starts the motor, which keeps
//               running (self-holding) until HStop
// In both wirings HEStop stops the motor, also in local mode; that is the
// emergency stop circuit. In local mode the other coils do not act. A motor
// error stops the motor by its own protection and keeps it from starting.
// A start takes start_time until the run feedback, a stop stop_time until it
// ends; a later start or stop cancels the one under way.
// The static running of the emulator is the motor: the test writes it to
// start or stop the motor locally or from outside, at once. Failures are
// given by writing into the emulator: remote FALSE (local mode), ENStart or
// ENStop FALSE (a circuit that does not act, a welded contactor), ENEStop
// FALSE (no emergency stop circuit), ENRun FALSE (the run feedback is lost),
// the static error (motor error).
//
// Timing
// The emulator runs with start_time ${START_TIME} ms and stop_time ${STOP_TIME} ms, Motor_Proc
// with over_time ${OVER_TIME} ms, unless a scenario says otherwise. A step that
// waits for a condition fails after ${MOVE_TIMEOUT} ms (the setup after ${SETUP_TIMEOUT} ms) unless
// it gives its own time limit, which leaves room for slow PLC cycles.
//
// Structure
// The test is a list of steps. Each run starts with a setup step: it writes
// the values of the run into both instances (defaults: motor stopped, all
// enables TRUE, remote TRUE, no error; Motor_Proc with enable_run TRUE, with
// run feedback), restarts Motor_Proc by writing _state UNKNOWN (with emergency
// FALSE and run_coil TRUE if the motor runs, as a PLC restart keeps it) and
// waits until it settles. Each step writes its values
// and commands in its first cycle, then ends when its until condition holds or
// its wait time has elapsed. It passes when it ended in time, its check
// condition holds at the end, its seen condition held in at least one cycle
// and its never condition in none. A failed step ends its run, and the test
// goes on with the next run.
// The expectations are written by hand for each scenario in tools/loop_test.js,
// not computed from the state machine: the one-cycle test covers the
// transitions, this test covers what a whole action leads to.
//
// Runs (n, wiring, scenario):
${runs}
//
// Scenarios. Each runs with WIRE_RUN and WIRE_PULSE unless it names a wiring.
// States are names of the state constants of Motor_Proc.
${steps}
`;
}

const text = v => typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
function describe_text(c) {
    return Object.entries(c).map(([key, v]) => key === 'state' ? `state ${v}` : v ? key : `NOT ${key}`).join(', ');
}
