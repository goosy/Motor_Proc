# Motor_Proc

电机控制功能块 Motor_Proc（标题 `Motor Controller`），按状态机实现，供 S7_SCL_Gen 的 motor 转换器使用。

## 文件

| 文件 | 说明 |
|---|---|
| `Motor_Proc(step7).scl` | Step 7（S7-300/400） |
| `Motor_Proc(portal).scl` | TIA Portal（S7-1200/1500） |
| `Motor_Proc(pcs7).scl` | PCS7，与 step7 版接口、代码相同，只多了属性（`S7_m_c`、`S7_shortcut`、`S7_dynamic` 等） |
| `motor_state.schematex` | 有运行反馈的电机的状态机 |
| `motor_stateless.schematex` | 无运行反馈的电机的状态机 |
| `motor_state.drawio` | 状态机的图 |
| `AS.yml` | GCL 配置示例 |
| `tools/` | 测试工具（Deno 脚本） |
| `s7pro/` | PLC 内测试用的 S7 工程和导入文件 |

状态机的唯一依据是两个 `.schematex` 文件，语法和规则见 `motor_state.schematex` 的文件头。三个 SCL 文件和 drawio 图都按它们实现；修改状态机后，用 `deno task check` 检查 SCL。

## 状态机要点

- 命令在转移之前统一过滤，见 `motor_state.schematex` 的 Events 段：
  - 本地模式或电机故障（blocked）时，只有急停 `E_stop_CMD` 起作用，`stop_CMD` 和 `start_CMD` 被丢弃；
  - 没有 `enable_run` 时，`start_CMD` 也被丢弃；
  - 同一周期有多个命令时，只保留 `E_stop_CMD`、`stop_CMD`、`start_CMD` 中的第一个；起不了作用的停止命令（电机已停）仍然压过启动命令，所以同一周期的停止和启动不会启动电机。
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
- `deno task gen`：生成 PLC 内测试，输出到 `s7pro/`。

`s7pro/` 不纳入 git。其中的 S7 工程归档（`*.zip`、`*.zapNN`）不是生成物，`deno task gen` 只写入下面列出的文件，不删除任何文件。上 PLC 前先运行一次 `deno task gen`。

### 外部检查

- `tools/motor_machine.js`：schematex 的解释器，每次跑一个 PLC 周期，给出期望输出。
  - 导出 STATES、INPUTS、`cases()`、`parse_machines()`、`run_machine()` 等。
  - `cases()` 的枚举顺序也是 PLC 内测试的用例顺序。
- `tools/check_state.js`：把三个 SCL 用正则翻译成 JS，与状态机逐一对比。
  - 7 个状态 × 2^12 种输入，去掉不可能的组合后为 11776 种。
  - 有差异或有转换从未被覆盖时，退出码为 1。
  - 局限：只认识现有的语法结构，不检查声明，定时器简化为 overtime 输入。

### PLC 内测试

`tools/gen_tester.js` 生成：

| 文件 | 平台 |
|---|---|
| `s7pro/Motor_Test(step7).scl` | Step 7 |
| `s7pro/Motor_Test(pcs7).scl` | PCS7 |
| `s7pro/Motor_Test(portal).scl` | TIA Portal，S7-1200 和 S7-1500 共用 |
| `s7pro/symbols.asc` | Step 7 符号表，step7 和 pcs7 共用 |
| `s7pro/Motor_Proc(*).scl` | 三个 Motor_Proc 源文件的副本，供导入 |

`s7pro/` 中的 `.scl` 文件都是 CRLF 换行，按各平台导入的编码写出：step7、pcs7 版为 GBK，Portal 版为带 BOM 的 UTF-8。仓库里的 Motor_Proc 源文件仍是 UTF-8、LF。

Motor_Tester 及其 DB 只用于发布前测试，应用方不需要。

#### 块号（Step 7、PCS7）

| 符号 | 块 |
|---|---|
| Motor_Proc | FB514 |
| Motor_Tester | FC514 |
| Motor_Test | DB514（FB514 的背景块） |
| Motor_Test_Result | DB515 |
| Motor_Test_Expect0..6 | DB516..DB522 |

Portal 版不生成符号表，块按名称引用，块号由 Portal 分配。

#### 原理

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

#### 使用注意

- Step 7、PCS7：SFC64 须先从 Standard Library 的 System Function Blocks 复制到项目的 Blocks 中。
- 编译前关闭打开着 DB515 等块的窗口，否则该块写不进去。
- PCS7 项目中须确认 FB514、FC514、DB514..DB522 空闲。

#### 验证情况

| 版本 | 外部检查 | PLC 内测试 |
|---|---|---|
| step7 | 通过 | 通过（CPU 315-2 PN/DP，11776 个用例） |
| pcs7 | 通过 | 未运行 |
| portal | 通过 | 通过（CPU 1212C、1512SP-1 PN、1513-1 PN，各 11776 个用例） |
