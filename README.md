# Motor_Proc

The motor control function block Motor_Proc (title `Motor Controller`), implemented as a state machine, used by the motor converter of S7_SCL_Gen.

## Files

| File | Description |
|---|---|
| `Motor_Proc(step7).scl` | Step 7 (S7-300/400) |
| `Motor_Proc(portal).scl` | TIA Portal (S7-1200/1500) |
| `Motor_Proc(pcs7).scl` | PCS7: same interface and code as the step7 version, with attributes added (`S7_m_c`, `S7_shortcut`, `S7_dynamic`, ...) |
| `motor_state.schematex` | State machine of a motor with run feedback |
| `motor_stateless.schematex` | State machine of a motor without run feedback |
| `motor_state.drawio` | Diagram of the state machine |
| `AS.yml` | Example GCL configuration |
| `tools/` | Test tools (Deno scripts) |
| `s7pro/` | S7 projects and import files for the PLC test |

The two `.schematex` files are the only source of truth for the state machine; their syntax and rules are described in the header of `motor_state.schematex`. The three SCL files and the drawio diagram follow them. After changing the state machine, check the SCL files with `deno task check`.

## State machine highlights

- Commands are filtered before the transitions, in the Events section of `motor_state.schematex`:
  - in local mode or with a motor error (blocked), only the emergency stop `E_stop_CMD` acts; `stop_CMD` and `start_CMD` are discarded;
  - `start_CMD` is also discarded without `enable_run`;
  - of several commands in the same cycle only the first of `E_stop_CMD`, `stop_CMD`, `start_CMD` is kept; a stop that cannot act (the motor is already stopped) still beats a start, so a stop and a start in the same cycle never start the motor.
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
- `deno task gen`: generates the PLC test into `s7pro/`.

`s7pro/` is not tracked by git. The S7 project archives in it (`*.zip`, `*.zapNN`) are not generated: `deno task gen` writes only the files listed below and deletes nothing. Run `deno task gen` before testing on a PLC.

### External check

- `tools/motor_machine.js`: interpreter of the schematex files; runs one PLC cycle and gives the expected outputs.
  - Exports STATES, INPUTS, `cases()`, `parse_machines()`, `run_machine()` and others.
  - The order in which `cases()` enumerates the cases is also the order of the cases in the PLC test.
- `tools/check_state.js`: translates the three SCL files to JavaScript with regular expressions and compares them with the state machine.
  - 7 states × 2^12 input combinations, 11776 after leaving out the impossible ones.
  - The exit code is 1 when there are differences or a transition is never taken.
  - Limits: only the constructs used today are understood, declarations are not checked, and the timer is reduced to the input overtime.

### PLC test

`tools/gen_tester.js` generates:

| File | Platform |
|---|---|
| `s7pro/Motor_Test(step7).scl` | Step 7 |
| `s7pro/Motor_Test(pcs7).scl` | PCS7 |
| `s7pro/Motor_Test(portal).scl` | TIA Portal, shared by S7-1200 and S7-1500 |
| `s7pro/symbols.asc` | Step 7 symbol table, shared by step7 and pcs7 |
| `s7pro/Motor_Proc(*).scl` | Copies of the three Motor_Proc sources, for import |

All `.scl` files in `s7pro/` have CRLF line endings, in the encoding each platform imports: GBK for step7 and pcs7, UTF-8 with BOM for Portal. The Motor_Proc sources in the repository stay UTF-8 with LF.

Motor_Tester and its DBs are only for testing before a release; applications do not need them.

#### Block numbers (Step 7, PCS7)

| Symbol | Block |
|---|---|
| Motor_Proc | FB514 |
| Motor_Tester | FC514 |
| Motor_Test | DB514 (instance DB of FB514) |
| Motor_Test_Result | DB515 |
| Motor_Test_Expect0..6 | DB516..DB522 |

The Portal version has no symbol table: blocks are referenced by name and Portal assigns the block numbers.

#### How it works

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

#### Notes

- Step 7, PCS7: copy SFC64 from System Function Blocks of the Standard Library into the Blocks of the project first.
- Close the windows of open blocks such as DB515 before compiling, otherwise those blocks are not written.
- In a PCS7 project, make sure FB514, FC514 and DB514..DB522 are free.

#### Status

| Version | External check | PLC test |
|---|---|---|
| step7 | passed | passed (CPU 315-2 PN/DP, 11776 cases) |
| pcs7 | passed | not run |
| portal | passed | passed (CPU 1212C, 1512SP-1 PN, 1513-1 PN, 11776 cases each) |
