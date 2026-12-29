# Pi 工具调用失败观测

课程作业（单人提交） · Pi v1.6.0 · 提交 faac585884ae2c013a6b1400f3e9e77f10b34bac

本作业在 Pi 的真实 AgentSession 中复现一个扩展观测缺口。旧扩展订阅执行后钩子，漏记参数校验阶段拒绝的调用。补丁将观察器移到 `tool_execution_end`，通过 `toolCallId` 输出每次调用的最终状态。测试量化工具执行次数，并比较下一轮模型输入和从磁盘重开的会话。

## 重放

在解压目录执行：

```sh
node replay.mjs
```

需要 Git、Node.js ≥22.19.0、npm、tar，以及安装阶段对 GitHub 和 npm 公共仓库的网络访问。验证环境为 Windows 11、Node.js 24.22.2、npm 11.19.1、Vitest 4.1.12。测试使用 Pi 自带的 faux provider，无需模型服务或 API 密钥。npm 在 Windows 使用系统命令解释器启动，建议在路径较短的本地目录解压。

脚本在当前目录创建独立的 `replay-*`，按顺序克隆固定提交、安装锁定依赖、运行上游基线、应用旧观察器、取得预期的失败断言、应用补丁、运行修复回归。旧版的预期退出码为 1，整个重放成功时退出码为 0。每步命令及退出码见新目录下的 `trace/exit-codes.json`。追加 `--check` 可运行 Pi 的仓库静态检查。

只复跑布尔值演示时，可进入生成的 `replay-*/pi/packages/coding-agent`，执行 `node ../../node_modules/vitest/dist/cli.js --run test/suite/tool-outcome-observer.test.ts -t boolean-false --reporter=verbose`。

运行 coding-agent 测试前，脚本编译 `pi-schema`，并从同版 npm 发行包复制生成的模型目录。源文件中的校验、执行和持久化由 Pi 固定提交提供。脚本验证源码提交、锁文件和发行包摘要，再运行上游 `check:model-data`。时间戳、执行毫秒数和会话条目 ID 每次可能不同，断言比较语义行为。保留的原始证据位于 `trace/`，重放会写入新目录。

## 交付物

| 路径 | 内容 |
| --- | --- |
| `report.pdf` / `report.html` | 8 页报告和可编辑源文件，末页留有本人填写区 |
| `manifest.json` | 版本、环境、退出码、证据摘要 |
| `fixtures/` | 固定模型输入和运行前预测 |
| `tests/tool-outcome-observer.test.ts` | 真实会话与 JSONL 回读的六组参数化测试，含显式 null 与布尔值 false 的变体验证 |
| `patch/01-observer-before.patch` | 在固定 Pi 提交上安装本作业的旧版示例观察器 |
| `patch/02-observe-terminal.patch` | 将示例观察器迁移到结束事件的一行行为变更 |
| `trace/before.log`、`trace/after.log` | 改动前失败和修复后回归的 Vitest 输出 |
| `trace/before/`、`trace/after/` | 各用例的运行轨迹及会话 JSONL，JSONL 的目录及含本机路径的系统提示分段已脱敏 |
| `trace/upstream-agent-loop.log`、`trace/upstream-session.log` | 上游范围化测试 |
| `trace/pi-check.log` | Pi 的静态检查 |
| `trace/session-unbuilt.log`、`trace/session-unhydrated.log`、`trace/hydrate.log` | 环境准备和修正依据 |

报告含基于实验材料的个人自评。末页收录布尔值 false 的预测、源码定位和运行证据。核验原始证据可用 PowerShell 的 `Get-FileHash -Algorithm SHA256`，摘要见 manifest。Pi 上游适用 MIT 许可，仓库许可见固定提交的 LICENSE。
