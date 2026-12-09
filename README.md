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

**公开网站**：https://zhiwenzhong.github.io/history-coordinate-skill/ ——任何人都可以直接提问，站长和访问者都不付费：

- **免费（默认）**：由 Google 的 Gemini 4 Hydrogen 回答；当天的免费额度用完，或重试两次仍然太忙时，自动改用备用的 Gemini 3.8 Flash（每个模型的免费额度分开计算；Flash 的免费层明显更慢）。访问者不需要登录或 API key。请求经过一个小中继（`relay/`，Cloudflare Worker），中继保管站长的 Gemini 免费层 key，并把请求转给 Google。所有访问者共享每日免费额度，用完后页面会提示改用自己的 key。按 Google 免费层条款，问题可能被 Google 用于改进其产品，页面上有提示。
- **自己的 Anthropic API key**：在「设置」中填入 [API key](https://console.anthropic.com/settings/keys)，由 Claude 回答（默认 Opus 5.5）。key 只存在浏览器里，只发送给 `api.anthropic.com`，费用计入访问者自己的账户。

「快速 / 标准 / 深入」对应 effort low / medium / high（免费模式下为 low / medium / xhigh，模型不支持的档位由中继降到它支持的最高一档；若被拒绝，自动不带该参数重试）。

**联网搜索**（输入框下方的开关，默认打开）：模型遇到训练截止之后的事、最新数据或需要核实的事实时先搜索，并在回答中注明来源。

- 免费模式：Gemini 免费层不含 Google 搜索，所以由中继代为搜索（`POST /search`）。默认搜索维基百科（中文问题搜中文维基）。配置了 Tavily key 时搜索全网，额度用完或出错时自动改用维基百科。
- 自己的 key：使用 Claude 自带的网页搜索（每题最多 5 次，每次约 $0.01，计入访问者的账户）；回答下方列出引用的来源。组织关闭了网页搜索时自动不联网回答。
- 在 claude.ai 里打开时不联网。

页面把 `SKILL.md` 作为系统提示，并把 `hcs` 的查询、评分、类比移植为模型可调用的工具；右侧面板有三页：「说明」（四个坐标 (T, L, P, F)、提问后的分析步骤、读数怎么看，第一次打开时默认显示）、「坐标读数」（实时显示维度压力、相似案例与被触发的机制卡）和「机制卡」。

| 文件 | 作用 |
|---|---|
| `ui/index.html`、`ui/app.js` | 页面与界面逻辑 |
| `ui/agent.js` | 系统提示、工具定义、三种运行方式（claude.ai 的 `sample`；免费中继；官方 SDK + 访问者的 key） |
| `ui/hcs.js` | 评分、相位、类比逻辑，与 Python 结果一致（`tests/test_ui.py` 校验） |
| `ui/data.json` | 由 `ui/build.py` 从 `SKILL.md`、`framework/`、`cases/` 生成 |
| `ui/config.json` | 免费模式中继的地址（`relay`）；留空则只有「自己的 key」一种方式 |
| `relay/worker.js`、`relay/wrangler.toml` | 免费模式的中继（Cloudflare Worker）：转发 Gemini 请求，并负责联网搜索 |
| `ui/vendor/anthropic-sdk-1.12.0.mjs` | 官方 `@anthropic-ai/sdk` 1.12.0 的浏览器打包（构建方法见 `ui/build.py`） |

- 修改 `SKILL.md`、`framework/`、`cases/` 后运行 `.venv/bin/python ui/build.py`；推送到 `main` 后，GitHub Actions（`.github/workflows/pages.yml`）会跑测试并重新部署网站。
- 公开网站的 `index.html` 带内容安全策略：脚本只来自本站和 cdnjs（带完整性校验），网络请求只能发往本站、`api.anthropic.com` 和 `ui/config.json` 里的中继。
- 本地预览：`.venv/bin/python ui/build.py --site _site && python3 -m http.server -d _site 8000`，打开 http://localhost:8000 。

#### 免费模式的中继（一次性设置，约 10 分钟，免费）

1. **Gemini key**：用 Google 账号登录 [Google AI Studio](https://aistudio.google.com/apikey)，创建 API key。**不要给这个项目开通结算（billing）**：免费层永远不会收费，中继被滥用最多只是用完当天的免费额度。
2. **部署中继**（需要 Node.js；第一步会在浏览器里登录或注册免费的 Cloudflare 账户）：

   ```bash
   cd relay
   npx wrangler login
   npx wrangler deploy                      # 输出中继地址：https://hcs-relay.<你的子域>.workers.dev
   npx wrangler secret put GEMINI_API_KEY   # 按提示粘贴第 1 步的 key（不会写进任何文件）
   ```

3. 把中继地址填进 `ui/config.json` 的 `relay`，提交并推送。打开 `https://hcs-relay.<你的子域>.workers.dev/models`，能看到 Gemini 4 Hydrogen 即说明 key 已生效。
4. （可选）**搜索全网**：在 [Tavily](https://app.tavily.com) 注册（免费计划每月 1,000 次搜索，不需要信用卡），复制 API key，然后运行 `npx wrangler secret put TAVILY_API_KEY`。`/models` 里的 `"search"` 会从 `"wikipedia"` 变为 `"tavily"`。公开网站使用前请先阅读 Tavily 的服务条款。

修改 `relay/worker.js` 后要在 `relay` 目录重新运行 `npx wrangler deploy`，中继才会更新（已设置的 key 会保留）。维基百科要求请求注明联系方式：中继会使用 `ALLOWED_ORIGINS` 中第一个 https 网址（本站），也可以在 `wrangler.toml` 的 `[vars]` 中设置 `CONTACT`。

中继只接受 `relay/wrangler.toml` 中 `ALLOWED_ORIGINS` 列出的网址（本站和本地预览），并固定模型与输出上限。要增加别的免费模型，在 `relay/worker.js` 的 `MODELS` 里加一项（第一项是默认模型，它太忙或额度用完时页面按顺序改用下一项），并先确认该服务的免费条款允许公开网站使用（例如 NVIDIA 的免费 API 只限原型开发）。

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
