# Local team diagrams · 本地团队架构

These are the original templates. Arrows show which results a role needs. Saved versions can differ.

以下是内置模板原图。箭头表示上游结果传给下游角色。本机修改后的版本可能不同。

## research-brief

Research brief

```mermaid
flowchart LR
  n1["Literature search"]
  n2["Research gaps"]
  n3["Data analysis"]
  n4["Hypotheses for review"]
  n1 --> n2
  n2 --> n4
  n3 --> n4
```

研究简报

```mermaid
flowchart LR
  n1["文献检索"]
  n2["研究空白"]
  n3["数据分析"]
  n4["假设设计与待审清单"]
  n1 --> n2
  n2 --> n4
  n3 --> n4
```

## us-stock

US stock research

```mermaid
flowchart LR
  n1["Research lead"]
  n2["Backtester"]
  n3["Auditor"]
  n4["Reviewer"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

美股研究

```mermaid
flowchart LR
  n1["研究员"]
  n2["回测员"]
  n3["独立复核员"]
  n4["验收员"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## shop-daily

Daily shop report

```mermaid
flowchart LR
  n1["Data check"]
  n2["Ad analysis"]
  n3["Cost analysis"]
  n4["Owner report"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

跨境电商日报

```mermaid
flowchart LR
  n1["数据核对"]
  n2["广告分析"]
  n3["成本分析"]
  n4["店主日报"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## research-lab

ClawTeam Research Lab

```mermaid
flowchart LR
  n1["CEO"]
  n2["Data Analyst"]
  n3["Literature Surveyor"]
  n4["Methodology Designer"]
  n4 --> n2
  n1 --> n3
  n3 --> n4
```

## invest-team

ClawTeam Capital

```mermaid
flowchart LR
  n1["Buffett Analyst"]
  n2["CEO"]
  n3["Fundamentals Analyst"]
  n4["Growth Analyst"]
  n5["Risk Manager"]
  n6["Sentiment Analyst"]
  n7["Technical Analyst"]
  n2 --> n1
  n2 --> n3
  n2 --> n4
  n1 --> n5
  n4 --> n5
  n7 --> n5
  n3 --> n5
  n6 --> n5
  n2 --> n6
  n2 --> n7
```

## super-dev

Superpowers Dev Shop

```mermaid
flowchart LR
  n1["CEO"]
  n2["Code Reviewer"]
  n3["Lead Engineer"]
  n4["Release Engineer"]
  n3 --> n2
  n1 --> n3
  n2 --> n4
```

## gstack

GStack

```mermaid
flowchart LR
  n1["CEO"]
  n2["CTO"]
  n3["QA Engineer"]
  n4["Release Engineer"]
  n5["Staff Engineer"]
  n1 --> n2
  n4 --> n3
  n5 --> n4
  n2 --> n5
```

## code-review

RedOak Review

```mermaid
flowchart LR
  n1["CEO"]
  n2["CI Integration Engineer"]
  n3["Code Reviewer"]
  n4["Design Reviewer"]
  n5["Security Reviewer"]
  n3 --> n2
  n4 --> n2
  n5 --> n2
  n1 --> n3
  n1 --> n4
  n1 --> n5
```

## creative-team

TÂCHES Creative

```mermaid
flowchart LR
  n1["CEO"]
  n2["Quality Auditor"]
  n3["Research Lead"]
  n4["Skills Architect"]
  n5["Strategy Director"]
  n6["Workflow Designer"]
  n6 --> n2
  n5 --> n3
  n3 --> n4
  n1 --> n5
  n4 --> n6
```

## agentsys

AgentSys Engineering

```mermaid
flowchart LR
  n1["CEO"]
  n2["CTO"]
  n3["QA & Release Lead"]
  n4["Research & Perf Analyst"]
  n5["Staff Engineer"]
  n1 --> n2
  n5 --> n3
  n1 --> n4
  n2 --> n5
```

## web-team

ClawTeam Engineering

```mermaid
flowchart LR
  n1["Backend Developer"]
  n2["CEO"]
  n3["DevOps Engineer"]
  n4["Frontend Developer"]
  n5["QA Engineer"]
  n2 --> n1
  n5 --> n3
  n2 --> n4
  n1 --> n5
  n4 --> n5
```

## daily-intel

Aeon Intelligence

```mermaid
flowchart LR
  n1["CEO"]
  n2["Crypto Analyst"]
  n3["Engineering Lead"]
  n4["Research Analyst"]
  n4 --> n1
  n3 --> n1
  n2 --> n1
```

## digital-studio

MiniMax Studio

```mermaid
flowchart LR
  n1["App Engineer"]
  n2["CEO"]
  n3["Document Producer"]
  n4["Graphics Engineer"]
  n5["Mobile Engineer"]
  n2 --> n1
  n2 --> n3
  n2 --> n4
  n2 --> n5
```

## google-equity

Google (GOOGL) · Equity research

```mermaid
flowchart LR
  n1["Research lead"]
  n2["Growth analyst"]
  n3["Valuation"]
  n4["Memo editor"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

Google（GOOGL）· 美股研究

```mermaid
flowchart LR
  n1["研究负责人"]
  n2["增长分析师"]
  n3["现金流与估值"]
  n4["研报主笔"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## equity-lab

AI equity research team

```mermaid
flowchart LR
  n1["Research lead"]
  n2["Backtester"]
  n3["Auditor"]
  n4["Reviewer"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

AI 美股研究团队

```mermaid
flowchart LR
  n1["研究员"]
  n2["回测员"]
  n3["独立复核员"]
  n4["验收员"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## release-check

Release readiness

```mermaid
flowchart LR
  n1["Release lead"]
  n2["Engineer"]
  n3["Tester"]
  n4["Reviewer"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

软件发布验收

```mermaid
flowchart LR
  n1["发布负责人"]
  n2["开发员"]
  n3["测试员"]
  n4["验收员"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## short-video

60-second explainer

```mermaid
flowchart LR
  n1["Producer"]
  n2["Writer"]
  n3["Director"]
  n4["Editor"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

60 秒视频策划

```mermaid
flowchart LR
  n1["制片"]
  n2["编剧"]
  n3["分镜师"]
  n4["审片"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## store-listing

Product listing review

```mermaid
flowchart LR
  n1["Catalog lead"]
  n2["Copywriter"]
  n3["Support"]
  n4["Merchandiser"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

电商商品上新

```mermaid
flowchart LR
  n1["商品经理"]
  n2["文案"]
  n3["客服"]
  n4["审核员"]
  n1 --> n2
  n1 --> n3
  n2 --> n4
  n3 --> n4
```

## pricing-study

Pricing comparison

```mermaid
flowchart LR
  n1["Analyst"]
  n2["Reviewer"]
  n3["Writer"]
  n1 --> n2
  n2 --> n3
```

竞品定价调研

```mermaid
flowchart LR
  n1["分析员"]
  n2["复核员"]
  n3["报告员"]
  n1 --> n2
  n2 --> n3
```

## feedback-triage

Feedback triage

```mermaid
flowchart LR
  n1["Researcher"]
  n2["Triage lead"]
  n3["Support lead"]
  n1 --> n2
  n2 --> n3
```

用户反馈分诊

```mermaid
flowchart LR
  n1["调研员"]
  n2["排查员"]
  n3["客服负责人"]
  n1 --> n2
  n2 --> n3
```

## opus-astra

Opus Planner + Astra Workers

```mermaid
flowchart LR
  n1["Opus · Planner"]
  n2["Astra · Design"]
  n3["Astra · Implementation"]
  n4["Astra · Independent tests"]
  n1 --> n2
  n1 --> n3
  n1 --> n4
```

Opus 规划，Astra 分工

```mermaid
flowchart LR
  n1["Opus · 任务规划"]
  n2["Astra · 技术方案"]
  n3["Astra · 实现草案"]
  n4["Astra · 独立测试"]
  n1 --> n2
  n1 --> n3
  n1 --> n4
```

## dual-review

One builds, one reviews

```mermaid
flowchart LR
  n1["A · Builder"]
  n2["B · Independent review"]
  n1 --> n2
```

一个做，一个审

```mermaid
flowchart LR
  n1["A · 执行"]
  n2["B · 独立复核"]
  n1 --> n2
```

## opening-review

Short video · The first 2 seconds

```mermaid
flowchart LR
  n1["Opening editor"]
  n2["Blind viewer"]
  n3["Five-second check"]
  n4["Results analyst"]
  n1 --> n2
  n2 --> n3
  n3 --> n4
```

短视频开头预审 · 前 2 秒

```mermaid
flowchart LR
  n1["开头编导"]
  n2["盲看观众"]
  n3["五秒复核"]
  n4["实测复盘"]
  n1 --> n2
  n2 --> n3
  n3 --> n4
```
