<!-- 由 framework/mechanisms.yaml 生成：hcs mechanisms --export-md framework/canon ；请勿手改 -->


# 典籍蒸馏：索引

不导入原文，而是把五类典籍的核心思想提炼为**机制卡**，每张卡映射到指标体系。
评分时 `hcs case score` 会列出被触发的机制卡；也可以用 `hcs mechanisms --indicator <id>` 反查。

| 来源 | 机制卡数 | 文件 |
|---|---|---|
| 史记 | 7 | [shiji.md](shiji.md) |
| 资治通鉴 | 8 | [zztj.md](zztj.md) |
| 两次世界大战史 | 8 | [world_wars.md](world_wars.md) |
| 宗教史 | 6 | [religion.md](religion.md) |
| 科技史 | 8 | [technology.md](technology.md) |

## 指标 → 机制卡

| 指标 | 名称 | 机制卡 |
|---|---|---|
| `D1.tax_base_erosion` | 税基侵蚀 | SJ-01、ZT-05、RL-03 |
| `D1.extraordinary_levies` | 临时税常态化 | SJ-01、SJ-02 |
| `D1.debt_service` | 债务与利息负担 | TC-04、TC-06 |
| `D1.monetary_anchor` | 货币锚失效 | ZT-07、WW-07 |
| `D1.arrears` | 体制内欠薪欠饷 | ZT-04 |
| `D2.army_effectiveness` | 正规军效能 | — |
| `D2.violence_outsourcing` | 暴力外包 | ZT-01、ZT-05 |
| `D2.military_burden` | 军费负担 | SJ-03、WW-04、TC-06 |
| `D3.elite_overproduction` | 精英过剩 | SJ-05 |
| `D3.office_selling` | 晋升与能力脱钩 | SJ-02、ZT-02、TC-05 |
| `D3.factionalism` | 精英内斗 | SJ-05、ZT-02、ZT-06 |
| `D3.succession` | 权力交接规则 | — |
| `D3.legitimacy` | 合法性叙事可信度 | SJ-03、SJ-04、SJ-06、ZT-01、ZT-07、WW-07、RL-01、RL-05、RL-06 |
| `D3.information` | 信息通道失真 | ZT-03、TC-07 |
| `D3.counter_networks` | 替代性组织网络 | ZT-06、RL-02、RL-06、TC-07 |
| `D4.real_wage` | 实际工资 / 生存余量 | SJ-04、WW-07 |
| `D4.youth_bulge` | 青年人口占比 | — |
| `D4.displaced` | 脱籍流民 / 无业流动人口 | SJ-04、ZT-04、RL-02 |
| `D4.subsistence_shock` | 生存冲击 | RL-02 |
| `D4.urbanization` | 城市化速度 | — |
| `D5.capital_flight` | 资本外逃与窖藏 | SJ-01、TC-04 |
| `D5.public_to_private` | 公产私化 | RL-03 |
| `D5.elite_exit` | 精英退出 | — |
| `D6.relative_power` | 相对实力份额变化 | WW-03、WW-04、WW-06、WW-08、TC-03 |
| `D6.overstretch` | 承诺/资源比 | SJ-02、ZT-04 |
| `D6.multi_front` | 多线压力 | WW-01 |
| `D6.crisis_instability` | 危机稳定性 / 升级自动化 | WW-01、WW-02、WW-05、WW-06、RL-04 |
| `D7.carrying_capacity` | 承载力与能源 | WW-02、WW-03、TC-08 |
| `D7.tech_gap` | 关键技术代差 | WW-04、TC-01、TC-02、TC-03、TC-05 |
| `D7.complexity_cost` | 维持复杂性的边际成本 | SJ-03 |

## 全部机制卡

| id | 名称 | 来源 | 置信度 |
|---|---|---|---|
| SJ-01 | 国家与市场的五级关系 | 史记 | medium |
| SJ-02 | 物盛则衰：积累本身催生过度扩张 | 史记 | medium |
| SJ-03 | 攻守之势异 | 史记 | medium |
| SJ-04 | 等死，死国可乎：反叛的激励计算 | 史记 | medium |
| SJ-05 | 与天下同利：精英联盟靠分配维系 | 史记 | medium |
| SJ-06 | 徙木立信：改革首先是可信度问题 | 史记 | medium |
| SJ-07 | 天道是邪非邪：不用德行解释结局 | 史记 | high |
| ZT-01 | 名分自坏：中央亲手承认篡夺 | 资治通鉴 | medium |
| ZT-02 | 才德之辨：选拔标准决定精英行为 | 资治通鉴 | medium |
| ZT-03 | 兼听则明，偏信则暗：信息通道决定纠错能力 | 资治通鉴 | medium |
| ZT-04 | 富而速亡：存量不能替代流量 | 资治通鉴 | medium |
| ZT-05 | 藩镇：暴力外包的长尾 | 资治通鉴 | high |
| ZT-06 | 党锢：清洗摧毁了吸收危机的精英网络 | 资治通鉴 | medium |
| ZT-07 | 王莽改制：按经典设计、无视激励 | 资治通鉴 | medium |
| ZT-08 | 司马光的盲点：补上食货 | 资治通鉴 | high |
| WW-01 | 承诺自动化压缩决策时间 | 两次世界大战史 | medium |
| WW-02 | 相互依存不保证和平 | 两次世界大战史 | medium |
| WW-03 | 资源时钟与「现在或永不」 | 两次世界大战史 | medium |
| WW-04 | 开局看战术，消耗看产能 | 两次世界大战史 | high |
| WW-05 | 和约的可执行性 | 两次世界大战史 | medium |
| WW-06 | 修正主义者的目标是否有限 | 两次世界大战史 | medium |
| WW-07 | 经济崩溃 → 政治极化 | 两次世界大战史 | high |
| WW-08 | 意识形态让位于地缘 | 两次世界大战史 | high |
| RL-01 | 宗教作为合法性供给 | 宗教史 | high |
| RL-02 | 千年王国运动：危机 + 跨地域网络 = 起义 | 宗教史 | high |
| RL-03 | 免税宗教机构的周期性没收 | 宗教史 | high |
| RL-04 | 普世主义战争 → 主权共存 | 宗教史 | medium |
| RL-05 | 世俗宗教与去神圣化冲击 | 宗教史 | medium |
| RL-06 | 教权与政权：制衡还是从属 | 宗教史 | low |
| TC-01 | 放大器还是约束改写者 | 科技史 | high |
| TC-02 | 通用技术的生产率滞后 | 科技史 | high |
| TC-03 | 扩散胜于发明 | 科技史 | medium |
| TC-04 | 技术革命伴随金融泡沫 | 科技史 | medium |
| TC-05 | 精英为保租金而阻挡技术 | 科技史 | medium |
| TC-06 | 军事革命催生财政国家 | 科技史 | medium |
| TC-07 | 通信技术先乱后控 | 科技史 | medium |
| TC-08 | 能源转型以数十年计 | 科技史 | high |
