# 典籍库（可选）

> 默认不导入原文：典籍的核心思想已提炼为机制卡（`framework/mechanisms.yaml`）。只有当你需要逐句出处时，才使用这里的导入与检索功能。

## 放置与导入

1. 把原文放进 `corpus/raw/`（支持 txt / md / html / epub / pdf；pdf 需要 `pdftotext`）。
2. 在 `corpus/manifest.yaml` 里登记：id、书名、证据等级、版权状态、章节标题正则。
3. 导入：`hcs ingest --manifest corpus/manifest.yaml`（只导入某几本：`--only zztj,shiji`）
4. 检索：`hcs search "辽饷 加派"`、`hcs search "裁驿" --work mingshi`

繁体原文可以用简体检索（需要 `pip install -e ".[zh]"` 安装 OpenCC）。多个关键词之间是"并且"关系；每个关键词按连续字符匹配。

## 版权规则

- `corpus/raw/` 和 `corpus/index.sqlite` 都在 `.gitignore` 中，**默认不提交任何原文和索引**。
- 公版古籍（《史记》《资治通鉴》等）可以从维基文库等来源获取。
- 有版权的书（如《大外交》）只在本地导入使用；仓库里只保留 manifest 条目和你自己的笔记。

## 章节正则怎么写

先看原文里章节标题长什么样，再写一个行首匹配的正则，用第一个括号分组作为章节名。

| 原文标题样式 | 正则 |
|---|---|
| `卷第一` / `卷一百九十二` | `^(卷第?[一二三四五六七八九十百零〇]+.*)$` |
| `项羽本纪第七` / `货殖列传第六十九` | `^(.{1,10}(本纪\|表\|书\|世家\|列传)第[一二三四五六七八九十]+)\s*$` |
| `第三章 均势` | `^(第[一二三四五六七八九十]+章.*)$` |
| `Chapter 12` | `^(Chapter \d+.*)$` |

导入后用 `hcs works` 查看节数与块数；节数明显不对时调整正则重新导入（同 id 会覆盖）。

## 计划中的补充材料（量化需要）

叙事性典籍给出机制与案例；量化还需要数字。以下材料与本框架的维度直接对应：

| 材料 | 维度 | 等级 |
|---|---|---|
| 各朝正史《食货志》《兵志》《选举志》《河渠志》《五行志》 | D1、D2、D3、D4 | B |
| 梁方仲《中国历代户口、田地、田赋统计》 | D1、D4 | C |
| 彭信威《中国货币史》 | D1 | C |
| CBDB 中国历代人物传记资料库 | D3（科举、仕途） | A/C |
| Seshat Global History Databank | 全部 | A/C |
| COW National Material Capabilities；Maddison Project | D6、D7 | A |
| Reinhart & Rogoff 危机数据库 | D1 | A |
