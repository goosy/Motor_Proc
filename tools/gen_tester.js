// Generate the PLC test of Motor_Proc from the state machine files.
//
// Usage: deno task gen
// Writes s7pro/Motor_Test(step7).scl and s7pro/Motor_Test(pcs7).scl with their
// common symbol table s7pro/symbols.asc, and
// s7pro/Motor_Test(portal).scl for an S7-1200 or S7-1500 in TIA Portal (no
// symbol table: Portal blocks are referenced by name).
// It also writes s7pro/Motor_Loop_Test(step7|pcs7|portal).scl, the closed-loop
// test of tools/loop_test.js, which runs Motor_Proc with the motor emulator.
// It also copies the three Motor_Proc(*).scl and the motor emulators
// tools/Motor_EMLT(step7|portal).scl into s7pro/; the Step 7 emulator serves
// PCS7 as well. All .scl files in s7pro/
// have CRLF line endings, in GBK for Step 7 and PCS7 and in UTF-8 with BOM for Portal.
// s7pro/ also holds the S7 projects (*.zip, *.zapNN), which are not generated:
// only the files named here are written, nothing is deleted.
//
// The test FC runs Motor_Proc for one cycle in every case of motor_machine.js
// cases(): it writes the state and the retained values into a test instance DB,
// calls the FB and compares the outputs with the expected ones, which this script
// computes from the state machine files and stores in a DB.

import iconv from 'npm:iconv-lite@0.6';
import { STATES, TIMED_STATES, INPUTS, cases, parse_machines, run_machine } from './motor_machine.js';
import { loop_source, RUNS, STEPS } from './loop_test.js';

// paths of the output files, relative to the root of the repository
const root = new URL('../', import.meta.url);
const OUT_DIR = 's7pro/';

// The .scl files in s7pro/ have CRLF line endings and the encoding each Siemens
// tool imports: GBK for Step 7 and PCS7, UTF-8 with BOM for Portal.
const BOM = String.fromCharCode(0xFEFF);
const CR = String.fromCharCode(0x0D);
const LF = String.fromCharCode(0x0A);
const ENCODINGS = {
    step7: { encoding: 'gbk', bom: false },
    pcs7: { encoding: 'gbk', bom: false },
    portal: { encoding: 'utf8', bom: true },
};
function write_scl(name, text, platform) {
    const { encoding, bom } = ENCODINGS[platform];
    const crlf_text = text.replace(BOM, '').replaceAll(CR, '').replaceAll(LF, CR + LF);
    Deno.writeFileSync(new URL(name, root), iconv.encode(crlf_text, encoding, { addBOM: bom }));
}
// Step 7 and PCS7 run the same test: Motor_Proc(pcs7).scl only adds attributes
// to Motor_Proc(step7).scl. They differ in the file names and the platform name.
const STEP7_VARIANTS = [
    { name: 'step7', title: 'Step 7' },
    { name: 'pcs7', title: 'PCS7' },
];
const CASES_PER_CYCLE = 100;
const TIME_SHORT = 7; // over_time of an overtime case (ms)
const ARM_WAIT = 10;  // time from arming the timer to running the overtime case (ms)
// Block numbers of the symbol table. motor_proc is the number of Motor_Proc in
// S7_SCL_Gen (src/symbols_buildin.yaml); change it if the project uses another.
// expect is the first of the DBs with the expectations, one per state. The
// loop_ blocks are those of the closed-loop test.
const SYMBOLS = {
    test: 514, inst: 514, result: 515, expect: 516, motor_proc: 514, emulator: 524,
    loop_test: 524, loop_inst: 543, loop_emulator: 544, loop_result: 545,
};

// Expected outputs of one case as a WORD:
//   bits 0..5  state
//   bit 8      run_coil
//   bit 9      start_coil
//   bit 10     stop_coil
//   bit 11     E_stop_coil
//   bit 12     emergency
//   bit 13     the timer is restarted (only when bit 14 is set)
//   bit 14     the new state is timed, so the timer restart is checked
const BITS = { run_coil: 8, start_coil: 9, stop_coil: 10, E_stop_coil: 11, emergency: 12 };
function encode(o) {
    let w = o.state;
    for (const [name, bit] of Object.entries(BITS)) if (o[name]) w |= 1 << bit;
    if (TIMED_STATES.includes(o.state)) {
        w |= 1 << 14;
        if (o.restart) w |= 1 << 13;
    }
    return w;
}

const machines = parse_machines();
const codes = Object.values(STATES);
const hex = w => `W#16#${w.toString(16).toUpperCase().padStart(4, '0')}`;

// Expectations of the cases of each state, in the order of cases(). They go into
// one DB per state: a DB stays small (6 KB at most), and the values are set in
// the assignment section, since a long initialization list is refused.
const expected = codes.map(() => []);
for (const input of cases()) expected[codes.indexOf(input._state)].push(encode(run_machine(machines, input)));
const total = expected.reduce((n, list) => n + list.length, 0);
const expect_name = i => `Motor_Test_Expect${i}`;
const expect_dbs = codes.map((code, i) => {
    const list = expected[i];
    const assignments = list.map((w, k) => w ? `expect[${k}] := ${hex(w)};` : '').filter(Boolean);
    const lines = [];
    for (let k = 0; k < assignments.length; k += 4) lines.push('  ' + assignments.slice(k, k + 4).join(' '));
    return `DATA_BLOCK "${expect_name(i)}"
TITLE = 'Motor_Proc test expectations'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
  expect : ARRAY[0..${list.length - 1}] OF WORD;   // cases of state ${code}
END_STRUCT
BEGIN
${lines.join('\n')}
END_DATA_BLOCK`;
}).join('\n\n');
const read_expect = codes.map((_, i) =>
    `      ${i}: expect := "${expect_name(i)}".expect["Motor_Test_Result".state_case];`).join('\n');
const state_case = codes.map((code, i) => `    ${i}: code := ${code};`).join('\n');
const decode = INPUTS.map((name, k) => `  ${`in_${name}`.padEnd(14)} := (bits AND ${hex(1 << k)}) <> W#16#0000;`).join('\n');
const timed_codes = TIMED_STATES.map(c => `code = ${c}`).join(' OR ');
const stateless_codes = [STATES.UNKNOWN, ...TIMED_STATES].map(c => `code = ${c}`).join(' OR ');
const actual_bits = Object.entries(BITS).map(([name, bit]) =>
    `  IF "Motor_Test".${name} THEN actual := actual OR ${hex(1 << bit)}; END_IF;`).join('\n');

const source = variant => `// Test of Motor_Proc for ${variant.title}.
// Generated by tools/gen_tester.js from motor_state.schematex and
// motor_stateless.schematex. Do not edit, generate it again.
//
// Before compiling, compile Motor_Proc(${variant.name}).scl, copy SFC 64 TIME_TCK from the
// Standard Library into the block folder and import the symbols of
// symbols.asc:
//   Motor_Proc            FB ${SYMBOLS.motor_proc}   MOTOR main AI FB
//   Motor_Tester          FC ${SYMBOLS.test}
//   Motor_Test            DB ${SYMBOLS.inst}   instance DB of Motor_Proc (FB ${SYMBOLS.motor_proc}), used only by this test
//   Motor_Test_Result     DB ${SYMBOLS.result}
//   Motor_Test_Expect0 .. Motor_Test_Expect${codes.length - 1}  DB ${SYMBOLS.expect} .. DB ${SYMBOLS.expect + codes.length - 1}
//
// Call "Motor_Tester" in OB1. It runs ${CASES_PER_CYCLE} cases per cycle, ${total} cases in all,
// then sets "Motor_Test_Result".done. The test passed when all_passed is TRUE.
// Set "Motor_Test_Result".restart to TRUE to run it again.
//
// A case is a state (code) and a combination of inputs (bits, bit k is the k-th
// name below). Each case runs Motor_Proc for one cycle and compares the outputs
// with the expect array of the DB of its state, encoded as described there.
//   ${INPUTS.map((n, k) => `${k} ${n}`).join(', ')}
// An overtime case takes two cycles. The first one arms the timer: it runs a
// cycle in STARTING with over_time := ${TIME_SHORT} ms and stops there. The case runs with the
// same over_time in a later cycle, ${ARM_WAIT} ms after arming (SFC 64 TIME_TCK), so the timer has run out.

DATA_BLOCK "Motor_Test" "Motor_Proc"
BEGIN
END_DATA_BLOCK

DATA_BLOCK "Motor_Test_Result"
TITLE = 'Motor_Proc test result'
AUTHOR : Goosy
FAMILY : GooLib
STRUCT
  restart : BOOL;               // set to TRUE to run the test again
  in_progress : BOOL;           // Motor_Tester is called and not done
  done : BOOL;                  // all cases have run
  all_passed : BOOL;            // done, and no case failed
  case_count : DINT;            // cases run so far
  fail_count : DINT;            // cases failed so far
  first_fail : DINT := L#-1;    // number of the first failed case, -1 for none
  first_state : INT;            // its state before the cycle
  first_bits : WORD;            // its inputs
  first_expect : WORD;          // its expected outputs
  first_actual : WORD;          // its actual outputs
  next_state : INT;             // the next case to try: index of the state
  next_bits : INT;              // and the combination of inputs
  state_case : INT;             // number of the next case within its state
  armed : BOOL;                 // the timer is armed for the next case, an overtime case
  armed_at : DINT;              // TIME_TCK when the timer was armed (ms)
END_STRUCT
BEGIN
END_DATA_BLOCK

// Expected outputs of every case, as a WORD:
//   bits 0..5 state, bit 8 run_coil, bit 9 start_coil, bit 10 stop_coil,
//   bit 11 E_stop_coil, bit 12 emergency, bit 13 the timer is restarted,
//   bit 14 the new state is timed, so bit 13 is checked.
// Elements not assigned are W#16#0000.

${expect_dbs}

FUNCTION "Motor_Tester" : VOID
TITLE = 'Motor_Proc test'
AUTHOR : Goosy
FAMILY : GooLib
VERSION : '1.0'

CONST
  CASES_PER_CYCLE := ${CASES_PER_CYCLE};
  CASE_TOTAL := ${total};
  STATE_COUNT := ${codes.length};
  BITS_COUNT := ${1 << INPUTS.length};
  TIME_LONG := 3600000;         // over_time of a case without overtime (ms)
  ${`TIME_SHORT := ${TIME_SHORT};`.padEnd(30)}// over_time of an overtime case (ms)
  ${`ARM_WAIT := ${ARM_WAIT};`.padEnd(30)}// time from arming to running an overtime case (ms)
END_CONST

VAR_TEMP
  n : INT;                      // cases run in this cycle
  code : INT;                   // state of the case
  bits : WORD;                  // inputs of the case
${INPUTS.map(name => `  in_${name} : BOOL;`).join('\n')}
  timed : BOOL;
  possible : BOOL;
  cmd_start : BOOL;
  cmd_stop : BOOL;
  cmd_E_stop : BOOL;
  expect : WORD;
  actual : WORD;
  elapsed : DINT;               // time since the timer was armed (ms)
END_VAR

BEGIN
IF "Motor_Test_Result".restart THEN
  "Motor_Test_Result".restart := FALSE;
  "Motor_Test_Result".done := FALSE;
  "Motor_Test_Result".all_passed := FALSE;
  "Motor_Test_Result".case_count := 0;
  "Motor_Test_Result".fail_count := 0;
  "Motor_Test_Result".first_fail := -1;
  "Motor_Test_Result".first_state := 0;
  "Motor_Test_Result".first_bits := W#16#0000;
  "Motor_Test_Result".first_expect := W#16#0000;
  "Motor_Test_Result".first_actual := W#16#0000;
  "Motor_Test_Result".next_state := 0;
  "Motor_Test_Result".next_bits := 0;
  "Motor_Test_Result".state_case := 0;
  "Motor_Test_Result".armed := FALSE;
END_IF;

n := 0;
WHILE NOT "Motor_Test_Result".done AND n < CASES_PER_CYCLE DO
  CASE "Motor_Test_Result".next_state OF
${state_case}
  ELSE:
    code := 0;
  END_CASE;
  bits := INT_TO_WORD("Motor_Test_Result".next_bits);
${decode}
  timed := ${timed_codes};
  // the same cases as cases() in tools/motor_machine.js
  possible := NOT (in_stateless AND (in_was_running OR NOT (${stateless_codes})))
    AND NOT (in_overtime AND NOT timed);

  IF possible THEN
    IF in_overtime AND NOT "Motor_Test_Result".armed THEN
      // Arm the timer and run the case in the next cycle. A cycle in STOPED
      // stops the timer, then a cycle in STARTING without any event starts it.
      "Motor_Test".run_signal := FALSE;
      cmd_start := FALSE;
      cmd_stop := FALSE;
      cmd_E_stop := FALSE;
      "Motor_Test"._state := 1;
      "Motor_Proc"."Motor_Test"(
        remote := TRUE, enable_run := TRUE, run := FALSE, stateless := FALSE, error := FALSE,
        over_time := TIME_SHORT,
        start_CMD := cmd_start, stop_CMD := cmd_stop, E_stop_CMD := cmd_E_stop);
      "Motor_Test"._state := 2;
      "Motor_Proc"."Motor_Test"(
        remote := TRUE, enable_run := TRUE, run := FALSE, stateless := FALSE, error := FALSE,
        over_time := TIME_SHORT,
        start_CMD := cmd_start, stop_CMD := cmd_stop, E_stop_CMD := cmd_E_stop);
      "Motor_Test_Result".armed := TRUE;
      "Motor_Test_Result".armed_at := TIME_TO_DINT(SFC64());
      EXIT;
    END_IF;
    IF in_overtime THEN
      // wait until the timer has run out; a negative value is a wrap of TIME_TCK
      elapsed := TIME_TO_DINT(SFC64()) - "Motor_Test_Result".armed_at;
      IF elapsed >= 0 AND elapsed < ARM_WAIT THEN
        EXIT;
      END_IF;
    END_IF;

    // the state and the values retained from the previous cycle
    "Motor_Test"._state := code;
    "Motor_Test".emergency := in_emergency;
    "Motor_Test".run_signal := in_was_running;
    "Motor_Test".run_coil := in_run_coil;
    cmd_start := in_start_CMD;
    cmd_stop := in_stop_CMD;
    cmd_E_stop := in_E_stop_CMD;
    IF in_overtime THEN
      "Motor_Proc"."Motor_Test"(
        remote := in_remote, enable_run := in_enable_run, run := in_run, stateless := in_stateless,
        error := in_error, over_time := TIME_SHORT,
        start_CMD := cmd_start, stop_CMD := cmd_stop, E_stop_CMD := cmd_E_stop);
    ELSE
      "Motor_Proc"."Motor_Test"(
        remote := in_remote, enable_run := in_enable_run, run := in_run, stateless := in_stateless,
        error := in_error, over_time := TIME_LONG,
        start_CMD := cmd_start, stop_CMD := cmd_stop, E_stop_CMD := cmd_E_stop);
    END_IF;

    CASE "Motor_Test_Result".next_state OF
${read_expect}
    ELSE:
      expect := W#16#FFFF;
    END_CASE;
    actual := INT_TO_WORD("Motor_Test".state) AND W#16#003F;
${actual_bits}
    IF (expect AND W#16#4000) <> W#16#0000 THEN
      actual := actual OR W#16#4000;
      // a restarted timer was called last with IN := FALSE
      IF NOT "Motor_Test".delayon.IN THEN actual := actual OR W#16#2000; END_IF;
    END_IF;

    IF actual <> expect THEN
      IF "Motor_Test_Result".fail_count = 0 THEN
        "Motor_Test_Result".first_fail := "Motor_Test_Result".case_count;
        "Motor_Test_Result".first_state := code;
        "Motor_Test_Result".first_bits := bits;
        "Motor_Test_Result".first_expect := expect;
        "Motor_Test_Result".first_actual := actual;
      END_IF;
      "Motor_Test_Result".fail_count := "Motor_Test_Result".fail_count + 1;
    END_IF;
    IF in_overtime THEN
      // stop the short timer, so that it does not run out in the next case
      "Motor_Test_Result".armed := FALSE;
      "Motor_Test"._state := 1;
      cmd_start := FALSE;
      cmd_stop := FALSE;
      cmd_E_stop := FALSE;
      "Motor_Proc"."Motor_Test"(
        remote := TRUE, enable_run := TRUE, run := FALSE, stateless := FALSE, error := FALSE,
        over_time := TIME_LONG,
        start_CMD := cmd_start, stop_CMD := cmd_stop, E_stop_CMD := cmd_E_stop);
    END_IF;
    "Motor_Test_Result".case_count := "Motor_Test_Result".case_count + 1;
    "Motor_Test_Result".state_case := "Motor_Test_Result".state_case + 1;
    n := n + 1;
  END_IF;

  // the next case
  "Motor_Test_Result".next_bits := "Motor_Test_Result".next_bits + 1;
  IF "Motor_Test_Result".next_bits >= BITS_COUNT THEN
    "Motor_Test_Result".next_bits := 0;
    "Motor_Test_Result".state_case := 0;
    "Motor_Test_Result".next_state := "Motor_Test_Result".next_state + 1;
    IF "Motor_Test_Result".next_state >= STATE_COUNT THEN
      "Motor_Test_Result".done := TRUE;
      "Motor_Test_Result".all_passed := "Motor_Test_Result".fail_count = 0
        AND "Motor_Test_Result".case_count = CASE_TOTAL;
    END_IF;
  END_IF;
END_WHILE;
"Motor_Test_Result".in_progress := NOT "Motor_Test_Result".done;
END_FUNCTION
`;
Deno.mkdirSync(new URL(OUT_DIR, root), { recursive: true });

// Step 7 symbol table in the fixed-width format of src/symbols.js in S7_SCL_Gen:
// 126,<name 23> <block 4><number 5><bit 2> <type 4><number 5> <comment 80>, CRLF
const symbol = (name, [block, no], [type, type_no], comment) => '126,' + name.padEnd(23) + ' '
    + block.padEnd(4) + String(no).padStart(5) + '  ' + ' '
    + type.padEnd(4) + String(type_no).padStart(5) + ' ' + comment.padEnd(80);
const asc = [
    symbol('Motor_Proc', ['FB', SYMBOLS.motor_proc], ['FB', SYMBOLS.motor_proc], 'MOTOR main AI FB'),
    symbol('Motor_Tester', ['FC', SYMBOLS.test], ['FC', SYMBOLS.test], 'Motor_Proc test'),
    symbol('Motor_Test', ['DB', SYMBOLS.inst], ['FB', SYMBOLS.motor_proc], 'Motor_Proc instance for the test'),
    symbol('Motor_Test_Result', ['DB', SYMBOLS.result], ['DB', SYMBOLS.result], 'Motor_Proc test result'),
    ...codes.map((code, i) => symbol(expect_name(i), ['DB', SYMBOLS.expect + i], ['DB', SYMBOLS.expect + i],
        `Motor_Proc test expectations of state ${code}`)),
    symbol('Motor_EMLT', ['FB', SYMBOLS.emulator], ['FB', SYMBOLS.emulator], 'motor emulator'),
    symbol('Motor_Loop_Tester', ['FC', SYMBOLS.loop_test], ['FC', SYMBOLS.loop_test], 'Motor_Proc closed-loop test'),
    symbol('Motor_Loop_Inst', ['DB', SYMBOLS.loop_inst], ['FB', SYMBOLS.motor_proc], 'Motor_Proc instance for the closed-loop test'),
    symbol('Motor_Loop_EMLT', ['DB', SYMBOLS.loop_emulator], ['FB', SYMBOLS.emulator], 'motor emulator instance for the closed-loop test'),
    symbol('Motor_Loop_Result', ['DB', SYMBOLS.loop_result], ['DB', SYMBOLS.loop_result], 'Motor_Proc closed-loop test result'),
];
for (const variant of STEP7_VARIANTS) {
    const scl_name = `${OUT_DIR}Motor_Test(${variant.name}).scl`;
    write_scl(scl_name, source(variant), variant.name);
    console.log(`${scl_name}: ${total} cases in ${codes.length} DBs`);
}
const asc_name = `${OUT_DIR}symbols.asc`;
Deno.writeTextFileSync(new URL(asc_name, root), asc.map(l => l + '\r\n').join(''));
console.log(`${asc_name}: ${asc.length} symbols`);

// ---- TIA Portal, S7-1200 and S7-1500 ----
// The same test as above. Differences: Portal syntax (# for local names, typed
// constants, VAR in DBs, 16# literals), and the wait after arming: the S7-1200
// has no TIME_TCK, so both CPUs use a TON in the result DB.

const portal_name = `${OUT_DIR}Motor_Test(portal).scl`;
const p_hex = w => `16#${w.toString(16).toUpperCase().padStart(4, '0')}`;
const p_expect_dbs = codes.map((code, i) => {
    const list = expected[i];
    const assignments = list.map((w, k) => w ? `expect[${k}] := ${p_hex(w)};` : '').filter(Boolean);
    const lines = [];
    for (let k = 0; k < assignments.length; k += 4) lines.push('   ' + assignments.slice(k, k + 4).join(' '));
    return `DATA_BLOCK "${expect_name(i)}"
TITLE = Motor_Proc test expectations
{ S7_Optimized_Access := 'TRUE' }
AUTHOR : Goosy
FAMILY : GooLib
VERSION : 0.1
NON_RETAIN
   VAR
      expect : Array[0..${list.length - 1}] of Word;   // cases of state ${code}
   END_VAR

BEGIN
${lines.join('\n')}
END_DATA_BLOCK`;
}).join('\n\n');
const p_read_expect = codes.map((_, i) =>
    `      ${i}:\n        #expect := "${expect_name(i)}".expect["Motor_Test_Result".state_case];`).join('\n');
const p_state_case = codes.map((code, i) => `    ${i}:\n      #code := ${code};`).join('\n');
const p_decode = INPUTS.map((name, k) =>
    `  ${`#in_${name}`.padEnd(15)} := (#bits AND ${p_hex(1 << k)}) <> 16#0000;`).join('\n');
const p_timed_codes = TIMED_STATES.map(c => `#code = ${c}`).join(' OR ');
const p_stateless_codes = [STATES.UNKNOWN, ...TIMED_STATES].map(c => `#code = ${c}`).join(' OR ');
const p_actual_bits = Object.entries(BITS).map(([name, bit]) =>
    `  IF "Motor_Test".${name} THEN\n    #actual := #actual OR ${p_hex(1 << bit)};\n  END_IF;`).join('\n');
const p_call = (args, over_time) => `"Motor_Test"(${args},
                 over_time := ${over_time},
                 start_CMD := #cmd_start, stop_CMD := #cmd_stop, E_stop_CMD := #cmd_E_stop);`;
const p_idle_args = 'remote := TRUE, enable_run := TRUE, run := FALSE, stateless := FALSE, error := FALSE';
const p_case_args = 'remote := #in_remote, enable_run := #in_enable_run, run := #in_run,\n'
    + '                 stateless := #in_stateless, error := #in_error';
const p_clear_cmds = `#cmd_start := FALSE;
      #cmd_stop := FALSE;
      #cmd_E_stop := FALSE;`;

const portal_source = `// Test of Motor_Proc for TIA Portal (S7-1200 or S7-1500).
// Generated by tools/gen_tester.js from motor_state.schematex and
// motor_stateless.schematex. Do not edit, generate it again.
//
// Before compiling, compile Motor_Proc(portal).scl. The blocks are referenced by
// name and Portal assigns their numbers:
//   Motor_Proc            FB   the block under test
//   Motor_Tester          FC   this test
//   Motor_Test            DB   instance DB of Motor_Proc, used only by this test
//   Motor_Test_Result     DB   the result
//   Motor_Test_Expect0 .. Motor_Test_Expect${codes.length - 1}  DB   expected outputs, one DB per state
//
// Call "Motor_Tester" in OB1. It runs ${CASES_PER_CYCLE} cases per cycle, ${total} cases in all,
// then sets "Motor_Test_Result".done. The test passed when all_passed is TRUE.
// Set "Motor_Test_Result".restart to TRUE to run it again.
//
// A case is a state (code) and a combination of inputs (bits, bit k is the k-th
// name below). Each case runs Motor_Proc for one cycle and compares the outputs
// with the expect array of the DB of its state, encoded as described there.
//   ${INPUTS.map((n, k) => `${k} ${n}`).join(', ')}
// An overtime case takes two cycles. The first one arms the timer: it runs a
// cycle in STARTING with over_time := ${TIME_SHORT} ms and stops there. The case runs with the
// same over_time in a later cycle, when the TON arm_wait of Motor_Test_Result,
// started at arming, has run ${ARM_WAIT} ms, so the timer of Motor_Proc has run out.

DATA_BLOCK "Motor_Test"
{ S7_Optimized_Access := 'FALSE' }
VERSION : 0.1
NON_RETAIN
"Motor_Proc"

BEGIN

END_DATA_BLOCK

DATA_BLOCK "Motor_Test_Result"
TITLE = Motor_Proc test result
{ S7_Optimized_Access := 'TRUE' }
AUTHOR : Goosy
FAMILY : GooLib
VERSION : 0.1
NON_RETAIN
   VAR
      restart : Bool;               // set to TRUE to run the test again
      in_progress : Bool;           // Motor_Tester is called and not done
      done : Bool;                  // all cases have run
      all_passed : Bool;            // done, and no case failed
      case_count : DInt;            // cases run so far
      fail_count : DInt;            // cases failed so far
      first_fail : DInt := -1;      // number of the first failed case, -1 for none
      first_state : Int;            // its state before the cycle
      first_bits : Word;            // its inputs
      first_expect : Word;          // its expected outputs
      first_actual : Word;          // its actual outputs
      next_state : Int;             // the next case to try: index of the state
      next_bits : Int;              // and the combination of inputs
      state_case : Int;             // number of the next case within its state
      armed : Bool;                 // the timer is armed for the next case, an overtime case
      arm_wait : TON_TIME;          // time since the timer was armed
   END_VAR

BEGIN

END_DATA_BLOCK

// Expected outputs of every case, as a Word:
//   bits 0..5 state, bit 8 run_coil, bit 9 start_coil, bit 10 stop_coil,
//   bit 11 E_stop_coil, bit 12 emergency, bit 13 the timer is restarted,
//   bit 14 the new state is timed, so bit 13 is checked.
// Elements not assigned are 16#0000.

${p_expect_dbs}

FUNCTION "Motor_Tester" : Void
TITLE = Motor_Proc test
{ S7_Optimized_Access := 'TRUE' }
AUTHOR : Goosy
FAMILY : GooLib
VERSION : 1.0
   VAR_TEMP
      n : Int;                      // cases run in this cycle
      code : Int;                   // state of the case
      bits : Word;                  // inputs of the case
${INPUTS.map(name => `      in_${name} : Bool;`).join('\n')}
      timed : Bool;
      possible : Bool;
      cmd_start : Bool;
      cmd_stop : Bool;
      cmd_E_stop : Bool;
      expect : Word;
      actual : Word;
   END_VAR

   VAR CONSTANT
      CASES_PER_CYCLE : Int := ${CASES_PER_CYCLE};
      CASE_TOTAL : DInt := ${total};
      STATE_COUNT : Int := ${codes.length};
      BITS_COUNT : Int := ${1 << INPUTS.length};
      TIME_LONG : DInt := 3600000;  // over_time of a case without overtime (ms)
      ${`TIME_SHORT : DInt := ${TIME_SHORT};`.padEnd(30)}// over_time of an overtime case (ms)
      ${`ARM_WAIT : Time := T#${ARM_WAIT}ms;`.padEnd(30)}// time from arming to running an overtime case
   END_VAR

BEGIN
IF "Motor_Test_Result".restart THEN
  "Motor_Test_Result".restart := FALSE;
  "Motor_Test_Result".done := FALSE;
  "Motor_Test_Result".all_passed := FALSE;
  "Motor_Test_Result".case_count := 0;
  "Motor_Test_Result".fail_count := 0;
  "Motor_Test_Result".first_fail := -1;
  "Motor_Test_Result".first_state := 0;
  "Motor_Test_Result".first_bits := 16#0000;
  "Motor_Test_Result".first_expect := 16#0000;
  "Motor_Test_Result".first_actual := 16#0000;
  "Motor_Test_Result".next_state := 0;
  "Motor_Test_Result".next_bits := 0;
  "Motor_Test_Result".state_case := 0;
  "Motor_Test_Result".armed := FALSE;
  "Motor_Test_Result".arm_wait(IN := FALSE, PT := #ARM_WAIT);
END_IF;

#n := 0;
WHILE NOT "Motor_Test_Result".done AND #n < #CASES_PER_CYCLE DO
  CASE "Motor_Test_Result".next_state OF
${p_state_case}
    ELSE
      #code := 0;
  END_CASE;
  #bits := INT_TO_WORD("Motor_Test_Result".next_bits);
${p_decode}
  #timed := ${p_timed_codes};
  // the same cases as cases() in tools/motor_machine.js
  #possible := NOT (#in_stateless AND (#in_was_running OR NOT (${p_stateless_codes})))
    AND NOT (#in_overtime AND NOT #timed);

  IF #possible THEN
    IF #in_overtime AND NOT "Motor_Test_Result".armed THEN
      // Arm the timer and run the case in a later cycle. A cycle in STOPED
      // stops the timer, then a cycle in STARTING without any event starts it.
      "Motor_Test".run_signal := FALSE;
      ${p_clear_cmds}
      "Motor_Test"._state := 1;
      ${p_call(p_idle_args, '#TIME_SHORT')}
      "Motor_Test"._state := 2;
      ${p_call(p_idle_args, '#TIME_SHORT')}
      "Motor_Test_Result".armed := TRUE;
      "Motor_Test_Result".arm_wait(IN := TRUE, PT := #ARM_WAIT);
      EXIT;
    END_IF;
    IF #in_overtime THEN
      // wait until the timer has run out
      "Motor_Test_Result".arm_wait(IN := TRUE, PT := #ARM_WAIT);
      IF NOT "Motor_Test_Result".arm_wait.Q THEN
        EXIT;
      END_IF;
    END_IF;

    // the state and the values retained from the previous cycle
    "Motor_Test"._state := #code;
    "Motor_Test".emergency := #in_emergency;
    "Motor_Test".run_signal := #in_was_running;
    "Motor_Test".run_coil := #in_run_coil;
    #cmd_start := #in_start_CMD;
    #cmd_stop := #in_stop_CMD;
    #cmd_E_stop := #in_E_stop_CMD;
    IF #in_overtime THEN
      ${p_call(p_case_args, '#TIME_SHORT')}
    ELSE
      ${p_call(p_case_args, '#TIME_LONG')}
    END_IF;

    CASE "Motor_Test_Result".next_state OF
${p_read_expect}
      ELSE
        #expect := 16#FFFF;
    END_CASE;
    #actual := INT_TO_WORD("Motor_Test".state) AND 16#003F;
${p_actual_bits.replace(/^/gm, '  ')}
    IF (#expect AND 16#4000) <> 16#0000 THEN
      #actual := #actual OR 16#4000;
      // a restarted timer was called last with IN := FALSE
      IF NOT "Motor_Test".delayon.IN THEN
        #actual := #actual OR 16#2000;
      END_IF;
    END_IF;

    IF #actual <> #expect THEN
      IF "Motor_Test_Result".fail_count = 0 THEN
        "Motor_Test_Result".first_fail := "Motor_Test_Result".case_count;
        "Motor_Test_Result".first_state := #code;
        "Motor_Test_Result".first_bits := #bits;
        "Motor_Test_Result".first_expect := #expect;
        "Motor_Test_Result".first_actual := #actual;
      END_IF;
      "Motor_Test_Result".fail_count := "Motor_Test_Result".fail_count + 1;
    END_IF;
    IF #in_overtime THEN
      // stop the short timer, so that it does not run out in the next case
      "Motor_Test_Result".armed := FALSE;
      "Motor_Test_Result".arm_wait(IN := FALSE, PT := #ARM_WAIT);
      "Motor_Test"._state := 1;
      ${p_clear_cmds}
      ${p_call(p_idle_args, '#TIME_LONG')}
    END_IF;
    "Motor_Test_Result".case_count := "Motor_Test_Result".case_count + 1;
    "Motor_Test_Result".state_case := "Motor_Test_Result".state_case + 1;
    #n := #n + 1;
  END_IF;

  // the next case
  "Motor_Test_Result".next_bits := "Motor_Test_Result".next_bits + 1;
  IF "Motor_Test_Result".next_bits >= #BITS_COUNT THEN
    "Motor_Test_Result".next_bits := 0;
    "Motor_Test_Result".state_case := 0;
    "Motor_Test_Result".next_state := "Motor_Test_Result".next_state + 1;
    IF "Motor_Test_Result".next_state >= #STATE_COUNT THEN
      "Motor_Test_Result".done := TRUE;
      "Motor_Test_Result".all_passed := "Motor_Test_Result".fail_count = 0
        AND "Motor_Test_Result".case_count = #CASE_TOTAL;
    END_IF;
  END_IF;
END_WHILE;
"Motor_Test_Result".in_progress := NOT "Motor_Test_Result".done;
END_FUNCTION
`;
write_scl(portal_name, portal_source, 'portal');
console.log(`${portal_name}: ${total} cases in ${codes.length} DBs`);

// ---- copies of Motor_Proc ----
// The sources of Motor_Proc are kept as UTF-8 with LF line endings.

for (const platform of Object.keys(ENCODINGS)) {
    const scl_name = `Motor_Proc(${platform}).scl`;
    write_scl(OUT_DIR + scl_name, Deno.readTextFileSync(new URL(scl_name, root)), platform);
    console.log(`${OUT_DIR}${scl_name}: copied`);
}

// ---- the closed-loop test ----

for (const [platform, title] of [['step7', 'Step 7'], ['pcs7', 'PCS7'], ['portal', 'TIA Portal (S7-1200 or S7-1500)']]) {
    const name = `${OUT_DIR}Motor_Loop_Test(${platform}).scl`;
    write_scl(name, loop_source(platform, title, SYMBOLS), platform);
    console.log(`${name}: ${RUNS.length} runs, ${STEPS.length} steps`);
}

// ---- copies of the motor emulator ----
// Kept in tools/ as UTF-8 with LF line endings, like Motor_Proc.

for (const platform of ['step7', 'portal']) {
    const scl_name = `Motor_EMLT(${platform}).scl`;
    write_scl(OUT_DIR + scl_name, Deno.readTextFileSync(new URL('tools/' + scl_name, root)), platform);
    console.log(`${OUT_DIR}${scl_name}: copied`);
}
