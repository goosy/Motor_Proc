# Motor_Proc

电机控制功能块 Motor_Proc（标题 `Motor Controller`），按状态机实现，供 S7_SCL_Gen 的 motor 转换器使用。

## 文件

| 文件 | 说明 |
|---|---|
| `Motor_Proc(step7).scl` | Step 7（S7-300/400） |
| `Motor_Proc(portal).scl` | TIA Portal（S7-1200/1500） |
| `Motor_Proc(pcs7).scl` | PCS7，与 step7 版接口、代码相同，只多了属性（`S7_m_c`、`S7_shortcut`、`S7_dynamic` 等） |
| `motor_state.schematex` | 状态机 |
| `motor_state.drawio` | 状态机的图 |
| `AS.yml` | GCL 配置示例 |
| `tools/` | 测试工具：Deno 脚本和电机模拟器 Motor_EMLT |
| `s7pro/` | PLC 内测试用的 S7 工程和导入文件 |

状态机的唯一依据是 `motor_state.schematex`，语法和规则见它的文件头。三个 SCL 文件和 drawio 图都按它实现；修改状态机后，用 `deno task check` 检查 SCL。

## 状态机要点

- 每个周期先执行前序（Prologue），再至多一个转换，最后执行后序（Epilogue），两者都以赋值的形式写在 `motor_state.schematex` 的文件头里。前序计算信号、过滤命令，后序清零命令。
- 命令在前序中过滤：
  - 本地模式或电机故障（blocked）时，只有急停 `E_stop_CMD` 起作用，`stop_CMD` 和 `start_CMD` 被丢弃；
  - 没有 `enable_run` 时，`start_CMD` 也被丢弃；
  - 同一周期有多个命令时，只保留 `E_stop_CMD`、`stop_CMD`、`start_CMD` 中的第一个；起不了作用的停止命令（电机已停）仍然压过启动命令，所以同一周期的停止和启动不会启动电机。
- 无运行反馈的电机（`run_wired` 为 FALSE）只经过 UNKNOWN、STARTING、STOPPING：启动或停止在超时、本地模式或电机故障时回到 UNKNOWN，启动没有 `enable_run` 时也回到 UNKNOWN，急停只在超时时回到 UNKNOWN。
- 电机故障不改变正在运行或已停的电机：保护性停机由电机自身完成，本块跟随运行反馈。
- STOPPING 遇故障不取消停止，等运行信号消失；超时后按运行反馈转 RUNNING 或 STOPED。本地模式立即取消。
- STARTING 遇故障对称处理。
- 故障不强制转 UNKNOWN。
- 急停由 `E_stop_coil` 实现，单线和双线回路都需要另接急停线圈；急停时同时输出 `stop_coil`、断开 `run_coil`。急停不要求运行反馈：
  - 急停在任何状态下都进入 STOPPING；在 RUNNING、STOPPING、STOP_FAILURE 中先于运行反馈判断；
  - 没有反馈下降沿时，停止信号输出到 `over_time` 结束；
  - 普通停止 `stop_CMD` 仍要求运行反馈。

## 测试

在子模块根目录运行：

- `deno task check`：外部检查，把 SCL 与状态机逐一对比。
- `deno task gen`：生成 PLC 内测试，输出到 `s7pro/`，包括单周期测试和闭环测试。

`s7pro/` 不纳入 git。其中的 S7 工程归档（`*.zip`、`*.zapNN`）不是生成物，`deno task gen` 只写入下面列出的文件，不删除任何文件。上 PLC 前先运行一次 `deno task gen`。

### 外部检查

- `tools/motor_machine.js`：`motor_state.schematex` 的解释器，每次跑一个 PLC 周期，给出期望输出。
  - 导出 STATES、INPUTS、`cases()`、`parse_machines()`、`run_machine()` 等。
  - `cases()` 的枚举顺序也是 PLC 内测试的用例顺序。
- `tools/check_state.js`：把三个 SCL 用正则翻译成 JS，与状态机逐一对比。
  - 7 个状态 × 2^12 种输入，去掉 STARTING、STOPPING 以外的超时后为 18432 种。
  - 周期结束后对比：输出、保持的 `run_signal` 和 `stop_signal`，以及被后序清零的命令。
  - 有差异或有转换从未被覆盖时，退出码为 1。
  - 局限：只认识现有的语法结构，不检查声明，定时器简化为 overtime 输入。

### PLC 内测试

`tools/gen_tester.js` 生成：

| 文件 | 说明 |
|---|---|
| `s7pro/Motor_Test(step7\|pcs7\|portal).scl` | 单周期测试 |
| `s7pro/Motor_Loop_Test(step7\|pcs7\|portal).scl` | 闭环测试 |
| `s7pro/symbols.asc` | Step 7 符号表，step7 和 pcs7 共用 |
| `s7pro/Motor_Proc(*).scl` | 三个 Motor_Proc 源文件的副本，供导入 |
| `s7pro/Motor_EMLT(step7\|portal).scl` | 电机模拟器的副本；PCS7 用 step7 版 |

各测试的 Portal 版由 S7-1200 和 S7-1500 共用。

`s7pro/` 中的 `.scl` 文件都是 CRLF 换行，按各平台导入的编码写出：step7、pcs7 版为 GBK，Portal 版为带 BOM 的 UTF-8。仓库里的源文件仍是 UTF-8、LF。

各测试 FC、模拟器及其 DB 只用于发布前测试，应用方不需要。

两个测试 FC 可以同时在 OB1 中调用，互不影响。每个测试只跑一遍，把其结果块的 `restart` 置为 TRUE 可重新运行。

#### 块号（Step 7、PCS7）

| 符号 | 块 |
|---|---|
| Motor_Proc | FB514 |
| Motor_Tester | FC514 |
| Motor_Test | DB514（FB514 的背景块） |
| Motor_Test_Result | DB515 |
| Motor_Test_Expect0..6 | DB516..DB522 |
| Motor_EMLT | FB524 |
| Motor_Loop_Tester | FC524 |
| Motor_Loop_Inst | DB543（FB514 的背景块） |
| Motor_Loop_EMLT | DB544（FB524 的背景块） |
| Motor_Loop_Result | DB545 |

Portal 版不生成符号表，块按名称引用，块号由 Portal 分配。

#### 单周期测试

- FC 每个周期跑 100 个用例，顺序与 `cases()` 相同。
- 每个用例先设置背景块的 `_state`、`emergency`、`run_signal`、`run_coil`，再调用 Motor_Proc 一次。
- 输出编码成 WORD，与期望值比较：
  - bit 0..5：state
  - bit 8：run_coil
  - bit 9：start_coil
  - bit 10：stop_coil
  - bit 11：E_stop_coil
  - bit 12：emergency
  - bit 13：定时器被重启（调用后 `delayon.IN` = FALSE）
  - bit 14：新状态有定时，此时才检查 bit 13
- 超时用例跨多个周期：
  - 第一个周期先以 STOPED 调用一次（停定时器），再在 STARTING 下以 `over_time := TIME_SHORT` 调用一次（启动定时器），然后结束本周期；
  - 等满 `ARM_WAIT` 后，以同样的 `over_time` 运行该用例，此时定时器已到时；
  - 用例运行后再以 STOPED 调用一次，免得短定时器影响下一个用例；
  - 须 `ARM_WAIT` > `TIME_SHORT`，现为 7 ms 和 10 ms；
  - 只隔一个周期不够：OB1 两个周期之间可能不到 1 ms。
- 等待的计时：Step 7、PCS7 用 SFC64（TIME_TCK）；S7-1200 没有 TIME_TCK，Portal 版改用结果块中的 `arm_wait : TON_TIME`。
- 期望值每个状态一个 DB，在 BEGIN 段逐个元素赋值，值为 0 的元素不写。不用声明初始化列表：数组过长时 Step 7 编译报错。

#### 结果块 Motor_Test_Result

- `restart`：置 TRUE 重新跑。
- `in_progress`：每次调用 Motor_Tester 结束时设为 `NOT done`，即已开始调用、尚未跑完。
- `done`、`all_passed`。
- `case_count`、`fail_count`。
- `first_fail`，以及首个失败用例的 state、bits、expect、actual。失败时用这些字段和 `cases()` 对照定位。
- `next_state`、`next_bits`、`state_case`。

#### 闭环测试

把 Motor_Proc 接到电机模拟器 Motor_EMLT 上，跨多个周期检查完整的动作。测试的设计、接线、时间和每个场景都写在生成的 `Motor_Loop_Test(*).scl` 的文件头里，场景定义在 `tools/loop_test.js`。

- 每个周期先用 Motor_Proc 上一周期的输出调用模拟器，再用模拟器的输出调用 Motor_Proc。
- 模拟器有两种接线方式，即它的 `mode`：
  - `WIRE_RUN`：只用 `run_coil`，无自保持；
  - `WIRE_PULSE`：用 `start_coil` 和 `stop_coil`，有自保持。
- 两种接线下 `E_stop_coil` 都能停机，本地模式也不例外；本地模式下其余线圈不起作用。电机故障时，电机由自身保护停机。
- 模拟器的静态变量 `running` 就是电机本身：测试直接写它，模拟就地启停或外部启停。故障通过写模拟器给出：本地模式、启动或停止回路不起作用、没有急停回路、运行反馈丢失、电机故障。
- 场景检查的内容包括：本地模式下 Motor_Proc 不进入 STARTING、STOPPING，并跟随就地启停；STARTING 中 `run_coil` 恒为 TRUE、STOPPING 中恒为 FALSE，与运行反馈无关；没有急停回路时，本地急停以 STOP_FAILURE 告终。
- 26 个场景，多数在两种接线下各跑一次，少数只跑一种：共 49 个运行、140 步。
- 每个运行先有一个准备步，写入该运行的参数并重启 Motor_Proc。每一步在条件满足或时间到时结束，然后检查结果。
- 期望值按场景手写，不由状态机计算。
- 整个测试约 2 分钟，PLC 周期越长越久。

结果块 Motor_Loop_Result：

- `restart`、`in_progress`、`done`、`all_passed`。
- `passed_count`、`fail_count`：运行数。
- `outcome[1..49]`：每个运行的结果，0 未运行，1 通过，2 超时，3 条件不满足。
- `first_run`、`first_step`（0 为准备步）、`first_outcome`、`first_state`、`first_feedback`：第一次失败的情况。
- `step`：当前步，在所有运行中统一计数。

#### 使用注意

- Step 7、PCS7：SFC64 须先从 Standard Library 的 System Function Blocks 复制到项目的 Blocks 中。
- 编译前关闭打开着 DB515 等块的窗口，否则该块写不进去。
- PCS7 项目中须确认 FB514、FB524、FC514、FC524、DB514..DB522、DB543..DB545 空闲。

#### 验证情况

| 版本 | 外部检查 | 单周期测试 | 闭环测试 |
|---|---|---|---|
| step7 | 通过 | 通过（CPU 315-2 PN/DP，11776 个用例） | 未运行 |
| pcs7 | 通过 | 未运行 | 未运行 |
| portal | 通过 | 通过（CPU 1212C、1512SP-1 PN、1513-1 PN，各 11776 个用例） | 未运行 |
