# Motor_Proc

The motor control function block Motor_Proc (title `Motor Controller`), implemented as a state machine, used by the motor converter of S7_SCL_Gen.

## Files

| File | Description |
|---|---|
| `Motor_Proc(step7).scl` | Step 7 (S7-300/400) |
| `Motor_Proc(portal).scl` | TIA Portal (S7-1200/1500) |
| `Motor_Proc(pcs7).scl` | PCS7: same interface and code as the step7 version, with attributes added (`S7_m_c`, `S7_shortcut`, `S7_dynamic`, ...) |
| `motor_state.schematex` | State machine |
| `motor_state.drawio` | Diagram of the state machine |
| `AS.yml` | Example GCL configuration |
| `tools/` | Test tools: Deno scripts and the motor emulator Motor_EMLT |
| `s7pro/` | S7 projects and import files for the PLC test |

`motor_state.schematex` is the only source of truth for the state machine; its syntax and rules are described in its header. The three SCL files and the drawio diagram follow it. After changing the state machine, check the SCL files with `deno task check`.

## State machine highlights

- Every cycle runs the Prologue, at most one transition, then the Epilogue, all given in the header of `motor_state.schematex` as assignments. The Prologue derives the signals and filters the commands; the Epilogue resets the commands.
- The commands are filtered in the Prologue:
  - in local mode or with a motor error (blocked), only the emergency stop `E_stop_CMD` acts; `stop_CMD` and `start_CMD` are discarded;
  - `start_CMD` is also discarded without `enable_run`;
  - of several commands in the same cycle only the first of `E_stop_CMD`, `stop_CMD`, `start_CMD` is kept; a stop that cannot act (the motor is already stopped) still beats a start, so a stop and a start in the same cycle never start the motor.
- A motor without run feedback (`run_wired` FALSE) only goes through UNKNOWN, STARTING and STOPPING: a start or stop ends in UNKNOWN at the timeout, in local mode or with a motor error, a start also without `enable_run`, an emergency stop only at the timeout.
- A motor error does not change a running or stopped motor: the motor's own protection stops it, and the block follows the run feedback.
- A fault in STOPPING does not cancel the stop: it waits for the run signal to go off, and at the timeout goes to RUNNING or STOPED by the run feedback. Local mode cancels at once.
- A fault in STARTING is handled the same way.
- A fault does not force the state to UNKNOWN.
- The emergency stop is done by `E_stop_coil`: single-wire and two-wire circuits both need an extra emergency stop coil. An emergency stop also outputs `stop_coil` and switches `run_coil` off. It does not require run feedback:
  - an emergency stop enters STOPPING from any state; in RUNNING, STOPPING and STOP_FAILURE it is checked before the run feedback;
  - without a falling edge of the feedback, the stop signal is output until `over_time` has elapsed;
  - a normal stop `stop_CMD` still requires run feedback.

## Testing

Run in the root of this repository:

- `deno task check`: external check, compares the SCL files with the state machine.
- `deno task gen`: generates the PLC tests into `s7pro/`: the one-cycle test and the closed-loop test.

`s7pro/` is not tracked by git. The S7 project archives in it (`*.zip`, `*.zapNN`) are not generated: `deno task gen` writes only the files listed below and deletes nothing. Run `deno task gen` before testing on a PLC.

### External check

- `tools/motor_machine.js`: interpreter of `motor_state.schematex`; runs one PLC cycle and gives the expected outputs.
  - Exports STATES, INPUTS, `cases()`, `parse_machines()`, `run_machine()` and others.
  - The order in which `cases()` enumerates the cases is also the order of the cases in the PLC test.
- `tools/check_state.js`: translates the three SCL files to JavaScript with regular expressions and compares them with the state machine.
  - 7 states × 2^12 input combinations, 18432 after leaving out overtime outside STARTING and STOPPING.
  - Compared after the cycle: the outputs, the retained `run_signal` and `stop_signal`, and the commands reset by the Epilogue.
  - The exit code is 1 when there are differences or a transition is never taken.
  - Limits: only the constructs used today are understood, declarations are not checked, and the timer is reduced to the input overtime.

### PLC test

`tools/gen_tester.js` generates:

| File | Description |
|---|---|
| `s7pro/Motor_Test(step7\|pcs7\|portal).scl` | One-cycle test |
| `s7pro/Motor_Loop_Test(step7\|pcs7\|portal).scl` | Closed-loop test |
| `s7pro/symbols.asc` | Step 7 symbol table, shared by step7 and pcs7 |
| `s7pro/Motor_Proc(*).scl` | Copies of the three Motor_Proc sources, for import |
| `s7pro/Motor_EMLT(step7\|portal).scl` | Copies of the motor emulator; PCS7 uses the step7 version |

The Portal version of each test is shared by S7-1200 and S7-1500.

All `.scl` files in `s7pro/` have CRLF line endings, in the encoding each platform imports: GBK for step7 and pcs7, UTF-8 with BOM for Portal. The sources in the repository stay UTF-8 with LF.

The testers, the emulator and their DBs are only for testing before a release; applications do not need them.

Call both FCs in OB1; they run at the same time without affecting each other. Each test runs once. Set `restart` of its result DB to TRUE to run it again.

#### Block numbers (Step 7, PCS7)

| Symbol | Block |
|---|---|
| Motor_Proc | FB514 |
| Motor_Tester | FC514 |
| Motor_Test | DB514 (instance DB of FB514) |
| Motor_Test_Result | DB515 |
| Motor_Test_Expect0..6 | DB516..DB522 |
| Motor_EMLT | FB524 |
| Motor_Loop_Tester | FC524 |
| Motor_Loop_Inst | DB543 (instance DB of FB514) |
| Motor_Loop_EMLT | DB544 (instance DB of FB524) |
| Motor_Loop_Result | DB545 |

The Portal version has no symbol table: blocks are referenced by name and Portal assigns the block numbers.

#### One-cycle test

- The FC runs 100 cases per cycle, in the order of `cases()`.
- Each case sets `_state`, `emergency`, `run_signal` and `run_coil` in the instance DB, then calls Motor_Proc once.
- The outputs are encoded into a WORD and compared with the expected value:
  - bit 0..5: state
  - bit 8: run_coil
  - bit 9: start_coil
  - bit 10: stop_coil
  - bit 11: E_stop_coil
  - bit 12: emergency
  - bit 13: the timer was restarted (`delayon.IN` = FALSE after the call)
  - bit 14: the new state is timed; only then is bit 13 checked
- An overtime case spans several cycles:
  - the first cycle calls once with STOPED (stops the timer), then once in STARTING with `over_time := TIME_SHORT` (starts the timer), and ends the cycle;
  - once `ARM_WAIT` has elapsed, the case runs with the same `over_time`, and the timer has expired;
  - after the case, one more call with STOPED keeps the short timer from affecting the next case;
  - `ARM_WAIT` must be greater than `TIME_SHORT`; they are 10 ms and 7 ms;
  - waiting a single cycle is not enough: two OB1 cycles can be less than 1 ms apart.
- Timing the wait: Step 7 and PCS7 use SFC64 (TIME_TCK); S7-1200 has no TIME_TCK, so the Portal version uses `arm_wait : TON_TIME` in the result DB.
- The expected values are in one DB per state, assigned element by element in the BEGIN section; elements whose value is 0 are not written. A declaration initialization list is not used: Step 7 refuses to compile one that is too long.

#### Result DB Motor_Test_Result

- `restart`: set TRUE to run again.
- `in_progress`: set to `NOT done` at the end of every call of Motor_Tester, so it means called and not done yet.
- `done`, `all_passed`.
- `case_count`, `fail_count`.
- `first_fail`, and the state, bits, expect and actual of the first failed case. After a failure, match these fields with `cases()` to find the case.
- `next_state`, `next_bits`, `state_case`.

#### Closed-loop test

It connects Motor_Proc to the motor emulator Motor_EMLT and checks whole actions over many cycles. The design of the test, the wiring, the timing and every scenario are written in the header of the generated `Motor_Loop_Test(*).scl`. The scenarios are in `tools/loop_test.js`.

- Every cycle calls the emulator with the outputs Motor_Proc gave in the last cycle, then Motor_Proc with the outputs of the emulator.
- The emulator runs as one of two wirings, its `mode`:
  - `WIRE_RUN`: `run_coil` only, without self-holding;
  - `WIRE_PULSE`: `start_coil` and `stop_coil`, with self-holding.
- In both wirings `E_stop_coil` stops the motor, also in local mode. In local mode the other coils do not act. A motor error stops the motor by its own protection.
- The static `running` of the emulator is the motor: the test writes it to start or stop the motor locally or from outside. Failures are given by writing into the emulator: local mode, a start or stop circuit that does not act, no emergency stop circuit, a lost run feedback, a motor error.
- The scenarios check, among others, that Motor_Proc never enters STARTING or STOPPING in local mode and follows a local start or stop, that `run_coil` stays TRUE in STARTING and FALSE in STOPPING whatever the run feedback says, and that an emergency stop in local mode without an emergency stop circuit ends in STOP_FAILURE.
- 26 scenarios. Most run with both wirings, a few with one: 49 runs, 140 steps.
- Each run starts with a setup step that writes the values of the run and restarts Motor_Proc. Each step ends when its condition holds or its time has elapsed, and is then checked.
- The expectations are written by hand for each scenario, not computed from the state machine.
- The test takes about 2 minutes, longer with a longer PLC cycle.

Result DB Motor_Loop_Result:

- `restart`, `in_progress`, `done`, `all_passed`.
- `passed_count`, `fail_count`: runs.
- `outcome[1..49]`: per run, 0 not run, 1 passed, 2 time limit, 3 condition.
- `first_run`, `first_step` (0 is the setup), `first_outcome`, `first_state`, `first_feedback`: the first failure.
- `step`: the current step, counted over all runs.

#### Notes

- Step 7, PCS7: copy SFC64 from System Function Blocks of the Standard Library into the Blocks of the project first.
- Close the windows of open blocks such as DB515 before compiling, otherwise those blocks are not written.
- In a PCS7 project, make sure FB514, FB524, FC514, FC524, DB514..DB522 and DB543..DB545 are free.

#### Status

| Version | External check | One-cycle test | Closed-loop test |
|---|---|---|---|
| step7 | passed | passed (CPU 315-2 PN/DP, 11776 cases) | not run |
| pcs7 | passed | not run | not run |
| portal | passed | passed (CPU 1212C, 1512SP-1 PN, 1513-1 PN, 11776 cases each) | not run |
