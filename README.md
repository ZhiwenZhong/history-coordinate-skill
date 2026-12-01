<div align="center">

# history-coordinate.skill · 历史坐标系

> 历史从不重复词句，但遵循同一套语法。

**让 AI 用历史的语法回答当下的问题：先定坐标，再看指标，再找同构案例和反例，最后给出分层、带置信度的判断。**

</div>

---

## 这是什么

结构参照 [nuwa-skills/adler-skill](https://github.com/nuwa-skills/adler-skill)（一个 `SKILL.md` 定义思维方式），但多了两样东西：

1. **量化层**：7 个维度、27 项压力指标，每项都有古代代理变量、现代数据源和 0–3 评分锚点；案例库支持维度画像与类比检索，并**强制包含反例**（同样信号却没有崩溃的案例）。
2. **证据层**：典籍原文检索（繁简互通），每条结果自带出处，证据分 A/B/C/D 四级。

| 部分 | 文件 |
|---|---|
| 思维方式（身份、坐标系、心智模型、分析协议、反模式） | `SKILL.md` |
| 坐标轴、指标、证据分级、功能等价、类比检查 | `framework/` |
| 案例库（元末、明末、清 1860、苏联 1985、英国 1976） | `cases/` |
| 典籍库（原文不入库） | `corpus/` |
| 命令行工具 | `hcs/` |

## 核心设计

- **坐标先于判断**：每个问题先定位到（时间尺度, 系统层级, 周期相位, 功能维度）。
- **机制 vs 参数**：机制（语法）大体稳定；约束条件（马尔萨斯约束、核威慑、人口转型、法币）会变。"这次不一样"和"什么都没变"同样是错误。
- **必须有反例**：只看崩溃案例是因变量选择偏差。种子库中，清 1860 与明末 1630 的指标相似度 0.89，却多延续了 52 年——差别在于精英联盟的选择与新财源。
- **防后见之明**：案例评分只能使用快照年及之前可观察的信息。
- **LLM 文本是 D 级**：可以提出假设，不能证明假设。

## 安装

```bash
git clone https://github.com/ZhiwenZhong/history-coordinate-skill.git
cd history-coordinate-skill
pip install -e ".[zh,dev]"      # zh：繁简转换（OpenCC）；dev：pytest
pytest -q
```

作为 Claude Skill 使用：把仓库目录放入 Claude 的 skills 目录（例如 `~/.claude/skills/history-coordinate/`），或用 `npx skills add ZhiwenZhong/history-coordinate-skill`。

## 用法

```bash
hcs indicators                              # 指标注册表
hcs case score cases/ming-late-1630.yaml    # 维度画像 + 相位提示
hcs case compare cases/qing-1860.yaml       # 找最相似的历史案例及其结局

hcs ingest --manifest corpus/manifest.yaml  # 导入典籍（先把原文放进 corpus/raw/）
hcs search "辽饷 加派"                       # 原文检索，带出处
hcs works                                   # 已导入的典籍

hcs power data/examples/power_SYNTHETIC.csv # CINC 相对实力指数（COW NMC 文件可直接读入，--year 1941）
hcs psi data/examples/psi_SYNTHETIC.csv --baseline 1960   # 结构-人口政治压力指数
```

所有命令加 `--json` 输出机器可读结果。

示例输出（`hcs case compare cases/qing-1860.yaml`）：

```
案例            相似度  共享维度  结局       距结局(年)
ming-late-1630  0.89    6         collapse   14
yuan-late-1345  0.76    4         collapse   23
ussr-1985       0.68    6         dissolved  6
uk-1976         0.56    6         reformed   3
```

清 1860 本身的结局是"存活 52 年"——这就是为什么指标只能给出压力画像，不能单独给出预言。

## 添加案例

复制 `cases/_schema.yaml`，按指标 id 填写评分、置信度和证据，然后 `hcs case validate cases/<id>.yaml`。优先补充**反例**。

## 状态与路线

- [x] v0.1 框架、指标、5 个种子案例（均为 provisional）、检索与量化工具
- [ ] 导入典籍：《资治通鉴》《史记》、两次世界大战、宗教史、科技史
- [ ] 用原文逐条核实种子案例，status 改为 verified
- [ ] 扩充案例库至 30+，其中至少三分之一为反例，之后才讨论"基准率"
- [ ] 接入 Seshat / COW / Maddison 数据
- [ ] 核对 PSI 分量的原始操作化

## 许可

MIT。典籍原文不随仓库分发。
