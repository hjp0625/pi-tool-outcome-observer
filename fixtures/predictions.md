# 运行前预测

有效请求和缺字段请求共用提示、工具、调用 ID、模型替身和会话设置。故障输入仅删除参数对象中的 `text` 键。

| 输入 | 预测的工具函数执行次数 | 预测的反馈 |
| --- | --- | --- |
| {"text":"hello"} | 1 | 执行后回调一次，终结事件成功，下一轮和重开的会话读到同一成功结果。 |
| {} | 0 | 在准备阶段被 schema 拒绝，跳过前后回调，终结事件及消息保留错误。旧观察器漏记，目标断言失败。 |
| {"text":""} | 1 | 字段存在且类型有效。记录一个成功结果。 |
| {"text":"throw"} | 1 | 执行函数抛错，运行时转换为错误结果。旧版和新版都应记录一次。 |

源码在准备参数之前就发出 `tool_execution_start`。按事件类型和调用 ID 对齐时，预计最后一个公共工具事件是 start。之后合法路径进入 `tool_call`，故障路径直接走 `tool_execution_end`。判断副作用以 execute 计数为准。

## 单人版补充预测：显式 null

只将合法输入的 `text` 从 `"hello"` 改为 JSON `null`，保持工具、schema、提示、ID 与模型替身不变。按直接类型匹配，null 看起来会被拒绝。复查 `validateToolArguments` 发现它以 `coerce: true` 编译 schema，`coerce.ts` 的 `tryString(null)` 会返回字符串 `"null"`。据此预测：工具执行 1 次并实际接收字符串 `"null"`，随后正常走 `tool_call`、执行、`tool_result` 和结束事件。两版观察器各记录一次成功，下一轮模型和重开的会话都收到 `echo:null`。通过直接采集工具体收到的值验证类型转换。

## 演示变体：布尔值 false

只将显式 null 用例的入参改为 `{"text":false}`。运行前预测：`validateToolArguments` 启用 `coerce: true`，`tryString` 会对布尔值调用 `String(value)`。因此工具体应执行 1 次，收到字符串 `"false"`，返回 `echo:false`。结束事件预计为 `isError: false`，原调用 ID、下一轮模型结果和会话回读仍对应同一次调用。两版观察器预计各记录一次成功。
