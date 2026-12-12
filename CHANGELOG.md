# Changelog

## v1.2 - 2026-12-12

The input `stateless` is replaced by `run_wired`: generate the instance DBs
again. Otherwise the behavior is unchanged, except when `run_wired` is
switched while the block runs.

### Changed

- **Breaking:** the input `stateless` is replaced by `run_wired`, its inverse,
  default TRUE: the run feedback is wired. A motor that set `stateless` TRUE
  now sets `run_wired` FALSE.
- The two state machine definitions are merged into `motor_state.schematex`;
  `motor_stateless.schematex` is removed. Its header now holds a Prologue and
  an Epilogue, assignments run in their order before and after the
  transitions: the signals and the command filter, and the reset of the
  commands. `motor_state.drawio` shows the one machine.
- Switching `run_wired` off while the block runs no longer forces the state to
  UNKNOWN: the state stays until a start or stop command, which then ends in
  UNKNOWN as for any motor without run feedback.
- The comments of the Step 7 version are in English.
- `deno task check` and the one-cycle PLC test also cover a motor without run
  feedback in every state (18432 cases); the check also compares the retained
  signals and the commands.

## v1.2 - 2026-12-12 (中文)

输入 `stateless` 改为 `run_wired`，需重新生成背景块。除运行中切换 `run_wired`
的情况外，行为不变。

### 变更

- **不兼容：** 输入 `stateless` 改为取反的 `run_wired`，默认 TRUE，表示运行反馈已接线。
  原来设 `stateless` 为 TRUE 的电机，改为设 `run_wired` 为 FALSE。
- 两个状态机定义合并为 `motor_state.schematex`，删除 `motor_stateless.schematex`。
  文件头新增 Prologue（前序）和 Epilogue（后序）两段，都是按顺序执行的赋值，分别在转换之前和
  之后执行：前者计算信号、过滤命令，后者清零命令。`motor_state.drawio` 只画一个状态机。
- 运行中关闭 `run_wired` 时不再强制转为 UNKNOWN：状态保持到下一个启动或停止命令，
  之后像无运行反馈的电机一样回到 UNKNOWN。
- Step 7 版的注释改为英文。
- `deno task check` 和单周期 PLC 测试也覆盖无运行反馈的电机处于任何状态的情况（18432 种）；
  检查还对比保持的信号和命令。

## v1.1 - 2026-12-07

The block interface is unchanged; the control logic is rewritten as a state
machine, so the behavior below differs from v1.0.

### Added

- PCS7 version `Motor_Proc(pcs7).scl`.
- State machine definitions `motor_state.schematex` (motor with run
  feedback) and `motor_stateless.schematex` (without it); the three SCL
  versions and `motor_state.drawio` follow them. An Events section filters
  the commands before the transitions: in local mode or with a motor error
  only the emergency stop acts, a start also needs `enable_run`, and of
  several commands in the same cycle only the first of emergency stop, stop,
  start is kept.
- Test tools (Deno): `deno task check` checks the three SCL versions against
  the state machine definitions; `deno task gen` generates the in-PLC tests
  for Step 7, PCS7 and Portal into `s7pro/`, with copies of the three
  Motor_Proc sources, in the encoding each platform imports. `s7pro/` also
  holds the S7 test projects and is not tracked.
- A motor emulator `tools/Motor_EMLT(step7|portal).scl` and a closed-loop
  test: `deno task gen` also generates `s7pro/Motor_Loop_Test(*).scl`, which
  runs Motor_Proc with the emulator, with and without self-holding, through
  26 scenarios, among them local start and stop, failed circuits, a lost
  run feedback and an emergency stop without an emergency stop circuit.
- README in English and Chinese. It states that single-wire and two-wire
  circuits both need an extra emergency stop coil for an emergency stop.

### Changed

- An emergency stop also outputs the stop coil and switches the run coil off.
- A stop command beats a start command only in the same cycle; otherwise the
  last command decides. A start does not cancel an emergency stop.
- A failed start or normal stop no longer blocks the other direction.
- A motor error no longer cancels a start or a normal stop: the block waits
  for the run feedback and decides by it at the timeout. Local mode still
  cancels at once.
- All three versions use the title "Motor Controller".

### Fixed

- An emergency stop works without run feedback: it enters STOPPING from every
  state, so a self-holding motor is stopped even when the feedback is lost.
  Without a falling edge of the feedback the stop signals last until
  `over_time` elapses. A normal stop still needs the run feedback.
- Portal version: the constant section is now a valid `VAR CONSTANT ... END_VAR` with typed constants.

## v1.1 - 2026-12-07 (中文)

块接口不变；控制逻辑重写为状态机，因此以下行为与 v1.0 不同。

### 新增

- PCS7 版本 `Motor_Proc(pcs7).scl`。
- 状态机定义 `motor_state.schematex`（有运行反馈的电机）和
  `motor_stateless.schematex`（无运行反馈）；三个 SCL 版本和
  `motor_state.drawio` 均以其为准。其中的 Events 段在转移之前统一过滤命令：
  本地模式或电机故障时只有急停起作用，启动还需要 `enable_run`，同一周期有多个
  命令时只保留急停、停止、启动中的第一个。
- 测试工具（Deno）：`deno task check` 按状态机定义检查三个 SCL 版本；
  `deno task gen` 把 Step 7、PCS7、Portal 的 PLC 内测试和三个 Motor_Proc 源文件的副本，
  按各平台导入的编码生成到 `s7pro/`。`s7pro/` 还放着 S7 测试工程，不纳入 git。
- 电机模拟器 `tools/Motor_EMLT(step7|portal).scl` 和闭环测试：`deno task gen`
  还生成 `s7pro/Motor_Loop_Test(*).scl`，把 Motor_Proc 接到模拟器上，在有、无
  自保持两种接线下运行 26 个场景，包括就地启停、回路失效、运行反馈丢失、没有急停
  回路时的急停等。
- 中英文 README，其中说明单线和双线回路都需要另接急停线圈才能实现急停。

### 变更

- 急停同时输出停止线圈并断开运行线圈。
- 停止命令只在同一周期内优先于启动命令；否则以最后一个命令为准。启动不会取消急停。
- 启动失败或正常停止失败不再阻塞反方向操作。
- 电机故障不再取消启动或正常停止：块等待运行反馈，在超时时据此判定。本地模式仍立即取消。
- 三个版本的标题统一为 "Motor Controller"。

### 修复

- 急停不再依赖运行反馈：任何状态下急停都进入 STOPPING，反馈丢失时自保持的电机也能停下。
  没有反馈下降沿时，停止信号持续到 `over_time` 到时。正常停止仍需要运行反馈。
- Portal 版本：常量段改为合法的 `VAR CONSTANT ... END_VAR`，常量带类型。
