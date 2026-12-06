<div align="center">

# history-coordinate.skill · 历史坐标系

> 历史从不重复词句，但遵循同一套语法。

**让 AI 用历史的语法回答当下的问题：先定坐标，再看指标，再调用典籍中提炼的机制，找同构案例和反例，最后给出分层、带置信度的判断。**

</div>

---

## 这是什么

用一个 `SKILL.md` 定义思维方式。与人物 Skill 不同，这里蒸馏的不是某一个人，而是**一套分析框架加五类典籍**，并配了一个量化工具。

| 层 | 内容 | 文件 |
|---|---|---|
| 思维方式 | 身份、四轴坐标系、心智模型、分析协议、反模式 | `SKILL.md` |
| 量化层 | 7 维 30 项压力指标（古代代理变量、现代数据源、0–3 评分锚点） | `framework/indicators.yaml` |
| **典籍蒸馏** | 《史记》《资治通鉴》、两次世界大战、宗教史、科技史 → 37 张机制卡，每张映射到指标 | `framework/mechanisms.yaml`、`framework/canon/` |
| 案例层 | 元末、明末、清 1860（反例）、苏联 1985、英国 1976（反例） | `cases/` |
| 方法护栏 | 证据分级、类比检查（参数变化清单）、古今功能等价 | `framework/` |
| 工具 | `hcs` 命令行 | `hcs/` |

## 典籍蒸馏：不存原文，只提炼机制

每部典籍被提炼为「总纲 + 盲点 + 机制卡」。一张机制卡长这样：

> **ZT-05 藩镇：暴力外包的长尾**（《资治通鉴·唐纪》）
> 危机中把军权与财权一并下放给地方统帅，可以救急；但这种授权会在一代人之内世袭化，并持续一个半世纪地侵蚀中央。
> 对应指标：`D2.violence_outsourcing`、`D1.tax_base_erosion`
> 案例：唐安史之乱后的节度使；东汉末州牧；清湘淮军 → 北洋 → 军阀
> 边界：不外包可能当场亡国（清 1860）；宋初「杯酒释兵权」是成功收回的例子。

给一个局势打分时，工具会自动列出**被触发的机制卡**——指标告诉你压力在哪里，机制卡告诉你历史上这种压力通常怎样演化，边界告诉你什么时候不会这样演化。

| 来源 | 机制卡 | 例 |
|---|---|---|
| 史记 | 7 | 善者因之…最下者与之争；攻守之势异；等死，死国可乎；与天下同利 |
| 资治通鉴 | 8 | 名分自坏；才德之辨；兼听则明；富而速亡；藩镇；党锢；王莽改制；司马光的盲点 |
| 两次世界大战 | 8 | 承诺自动化；相互依存不保和平；资源时钟；消耗看产能；和约可执行性 |
| 宗教史 | 6 | 合法性供给；千年王国运动；免税教产的周期性没收；去神圣化冲击 |
| 科技史 | 8 | 放大还是改写；生产率滞后；扩散胜于发明；技术泡沫；通信技术先乱后控 |

## 核心设计

- **坐标先于判断**：每个问题先定位到（时间尺度, 系统层级, 周期相位, 功能维度）。
- **机制 vs 参数**：机制大体稳定；约束条件（马尔萨斯约束、核威慑、人口转型、法币）会变。"这次不一样"和"什么都没变"同样是错误。
- **必须有反例**：只看崩溃案例是因变量选择偏差。种子库中，清 1860 与明末 1630 的指标相似度 0.89，却多延续了 52 年。
- **防后见之明**：案例评分只能使用快照年及之前可观察的信息。
- **LLM 文本是 D 级**：可以提出假设，不能证明假设。

## 安装

```bash
git clone https://github.com/ZhiwenZhong/history-coordinate-skill.git
cd history-coordinate-skill
python3 -m venv .venv            # Homebrew 等受管 Python 不允许直接 pip install
.venv/bin/pip install -e ".[dev]"
.venv/bin/pytest -q
```

之后用 `.venv/bin/hcs …`，或先 `source .venv/bin/activate` 再用 `hcs …`。

作为 Claude Skill 使用：把仓库目录放入 Claude 的 skills 目录（例如 `~/.claude/skills/history-coordinate/`），或 `npx skills add ZhiwenZhong/history-coordinate-skill`。

## 用法

```bash
hcs indicators                               # 指标注册表
hcs mechanisms                               # 全部机制卡
hcs mechanisms --indicator D2.violence_outsourcing   # 某个指标对应哪些历史机制
hcs mechanisms --id WW-02                    # 机制卡详情

hcs case score cases/ming-late-1630.yaml     # 维度画像 + 相位提示 + 被触发的机制卡
hcs case compare cases/qing-1860.yaml        # 最相似的历史案例及其结局

hcs power data/examples/power_SYNTHETIC.csv  # CINC 相对实力指数（可直接读 COW NMC 文件，--year 1941）
hcs psi data/examples/psi_SYNTHETIC.csv --baseline 1960   # 结构-人口政治压力指数
```

所有命令加 `--json` 输出机器可读结果。

### 网页界面

**公开网站**：https://zhiwenzhong.github.io/history-coordinate-skill/ ——任何人都可以直接提问。网站没有服务器，站长不付费，访问者有两种方式：

- **免费（默认）**：通过 [Puter](https://puter.com) 调用 Claude。第一次提问时弹出 Puter 登录窗口，会自动创建临时账号（也可以用自己的账号），用量计入访问者自己的 Puter 免费额度，不需要 API key。默认 Claude Haiku 5.5（最省额度），可换 Sonnet 5.5 / Opus 5.5。Puter 是第三方服务，问题经由 puter.com 发送给模型。
- **自己的 Anthropic API key**：在「设置」中填入 [API key](https://console.anthropic.com/settings/keys)，key 只存在浏览器里，只发送给 `api.anthropic.com`，费用计入访问者自己的账户。默认 Claude Opus 5.5。

「快速 / 标准 / 深入」对应 effort low / medium / high（免费模式下作为 Puter 的 `reasoning_effort` 传入，被拒绝时自动不带它重试）。

页面把 `SKILL.md` 作为系统提示，并把 `hcs` 的查询、评分、类比移植为 Claude 可调用的工具；右侧面板实时显示维度压力、相似案例与被触发的机制卡。

| 文件 | 作用 |
|---|---|
| `ui/index.html`、`ui/app.js` | 页面与界面逻辑；免费模式才载入 Puter.js（`https://js.puter.com/v2/`） |
| `ui/agent.js` | 系统提示、工具定义、三种运行方式（claude.ai 的 `sample`；Puter；官方 SDK + 访问者的 key） |
| `ui/hcs.js` | 评分、相位、类比逻辑，与 Python 结果一致（`tests/test_ui.py` 校验） |
| `ui/data.json` | 由 `ui/build.py` 从 `SKILL.md`、`framework/`、`cases/` 生成 |
| `ui/vendor/anthropic-sdk-1.12.0.mjs` | 官方 `@anthropic-ai/sdk` 1.12.0 的浏览器打包（构建方法见 `ui/build.py`） |

- 修改 `SKILL.md`、`framework/` 或 `cases/` 后运行 `.venv/bin/python ui/build.py`；推送到 `main` 后，GitHub Actions（`.github/workflows/pages.yml`）会跑测试并重新部署网站。
- 公开网站的 `index.html` 带内容安全策略：脚本只来自本站、cdnjs（带完整性校验）和 `js.puter.com`，网络请求只能发往本站、`api.anthropic.com` 和 Puter（`api.puter.com`、`puter.com`）。Puter.js 不提供固定版本，无法加完整性校验，所以只在免费模式下载入。
- 本地预览：`.venv/bin/python ui/build.py --site _site && python3 -m http.server -d _site 8000`，打开 http://localhost:8000 。

修改 `framework/mechanisms.yaml` 后运行 `hcs mechanisms --export-md framework/canon` 重新生成可读文档。

示例（`hcs case compare cases/qing-1860.yaml`）：

```
案例            相似度  共享维度  结局       距结局(年)
ming-late-1630  0.89    6         collapse   14
yuan-late-1345  0.76    4         collapse   23
ussr-1985       0.68    6         dissolved  6
uk-1976         0.56    6         reformed   3
```

清 1860 本身的结局是"存活 52 年"——指标只能给出压力画像，不能单独给出预言。

## 扩展

- **加机制卡**：在 `framework/mechanisms.yaml` 按格式添加，必须写「边界/反例」；`pytest` 会检查指标 id 是否有效。
- **加案例**：复制 `cases/_schema.yaml`，`hcs case validate cases/<id>.yaml`。优先补充反例。
- **（可选）原文检索**：如果以后需要逐句出处，可把原文放进 `corpus/raw/` 用 `hcs ingest` 导入，详见 `corpus/README.md`。原文与索引不入库。

## 路线

- [x] v0.1 框架、指标、种子案例、量化工具
- [x] v0.2 典籍蒸馏：五类典籍 37 张机制卡，接入指标与评分
- [ ] 核实种子案例与机制卡中标注「待核对」的史实，status 改为 verified
- [ ] 扩充案例库至 30+，其中至少三分之一为反例，之后才讨论"基准率"
- [ ] 接入 Seshat / COW / Maddison 数据
- [ ] 核对 PSI 分量的原始操作化

## 许可

MIT。
