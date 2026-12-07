// Check that the SCL files implement motor_state.schematex and
// motor_stateless.schematex.
//
// Usage: deno task check
//
// Every state is run for one PLC cycle with every combination of inputs, once
// through the state machine files and once through each SCL file, and the
// outputs are compared. The exit code is 1 when they differ or when a
// transition of the state machine is never taken.
//
// Limits: the SCL is translated to JavaScript with regular expressions, so only
// the constructs used today are understood (CASE, IF/ELSIF/ELSE, AND/OR/NOT,
// the delayon call with IN and PT). Declarations are not checked, and the timer
// is reduced to the input overtime. Compiling and the PLC test cover the rest.

import { STATES, TIMED_STATES, INPUTS, OUTPUTS, read, state_name, machine_name, cases, parse_machines, run_machine } from './motor_machine.js';

const VARIANTS = ['step7', 'portal', 'pcs7'];

function load_scl(variant) {
    let body = read(`Motor_Proc(${variant}).scl`);
    body = body.slice(body.indexOf('\nBEGIN') + 6, body.indexOf('END_FUNCTION_BLOCK'))
        .replace(/\/\/.*/g, '').replace(/#/g, '');
    body = body
        .replace(/delayon\(\s*IN := ([^]*?),\s*PT := delaytime\);/g, (_, e) => `ton_call(${e});`)
        .replace(/CASE (\w+) OF/g, 'switch($1){case -1:')
        .replace(/END_CASE;/g, 'break;}')
        .replace(/^  ([A-Z_]+): *$/gm, 'break;case $1:')
        .replace(/<>/g, '!==')
        .replace(/:=/g, '@A').replace(/(?<![!=])=(?!=)/g, '===').replace(/@A/g, '=')
        .replace(/\bEND_IF;/g, '}')
        .replace(/\bELSIF\b([^]*?)\bTHEN\b/g, '} else if($1){')
        .replace(/\bELSE\b/g, '} else {')
        .replace(/\bIF\b([^]*?)\bTHEN\b/g, 'if($1){')
        .replace(/\bAND\b/g, '&&').replace(/\bOR\b/g, '||').replace(/\bNOT\b/g, '!')
        .replace(/\bTRUE\b/g, 'true').replace(/\bFALSE\b/g, 'false');
    try {
        return new Function('d', 'states', 'ton_call', `with(d){with(states){${body}}}`);
    } catch (e) {
        throw Error(`cannot translate Motor_Proc(${variant}).scl: ${e.message}`);
    }
}

const TEMPS = {
    blocked: false, start_blocked: false, stop_request: false, start_request: false, E_stop_request: false,
    last_state: 0, stop_signal: false, start_coil: false, stop_coil: false, E_stop_coil: false, state: 0,
};

// The first delayon call reports overtime, a later call with IN := FALSE restarts the timer.
function run_scl(fn, input) {
    const data = { ...TEMPS, ...input, run_signal: input.was_running, delayon: { Q: false } };
    let first = true, restart = false;
    fn(data, STATES, on => {
        if (first) {
            first = false;
            data.delayon.Q = on && input.overtime;
        } else if (!on) {
            restart = true;
        }
    });
    return { ...data, restart };
}

const machines = parse_machines();
const taken = new Set();
let failed = false;
for (const variant of VARIANTS) {
    const fn = load_scl(variant);
    let count = 0;
    const differences = {};
    for (const input of cases()) {
        count++;
        const expected = run_machine(machines, input, taken), actual = run_scl(fn, input);
        const keys = OUTPUTS.filter(k => expected[k] !== actual[k]);
        if (TIMED_STATES.includes(expected.state) && expected.restart !== actual.restart) keys.push('restart');
        if (!keys.length) continue;
        const key = `${machine_name(input)}.${state_name(input._state)}: `
            + keys.map(k => `${k} expected=${expected[k]} scl=${actual[k]}`).join(', ');
        (differences[key] ??= { count: 0, example: INPUTS.filter(name => input[name]).join(' ') }).count++;
    }
    const n = Object.keys(differences).length;
    console.log(`${variant}: ${count} combinations, ${n} differences`);
    for (const [key, { count, example }] of Object.entries(differences)) console.log(`  ${key} (${count}x, e.g. ${example})`);
    if (n) failed = true;
}
for (const [name, machine] of Object.entries(machines)) for (const list of Object.values(machine.transitions)) for (const t of list) {
    if (taken.has(t)) continue;
    console.log(`never taken in ${name}:`, t.line);
    failed = true;
}
Deno.exitCode = failed ? 1 : 0;
