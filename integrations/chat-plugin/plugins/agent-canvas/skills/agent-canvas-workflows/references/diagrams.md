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
