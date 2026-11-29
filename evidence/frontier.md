# Claude Max / Ultra Subscription Frontier (`max` profile, `fable_weight = 4.0`)

*Generated deterministically by `node tools/frontier.js` from `evidence/points.csv` (1361 verified rows across 71 sources; snapshot date `2026-11-28`). Do not edit manually — regenerate via `node tools/frontier.js`.*

## Profile Economics & Dataset Composition

- **Profile**: `max` | **Fable Cost Multiplier (`fable_weight`)**: `4.0x`
- **Weight Rationale**: Models ~4.0x Opus 5.5 monthly headroom over Fable 5.2 under Anthropic's 50% weekly Fable cap (Theo ~$14K vs ~$3K/mo; paddo.dev 3.5x-5x; 1xy74hy 4.2x-7x; 1xjiwiq ~$2.3K/wk Opus vs ~$470-$650/wk Fable; Anthropic confirmation that the extra 60% API cache-read cut did not carry to subscription meters).
- **Dataset Composition**: 1361 verified rows — `independent`: 953, `vendor`: 237, `empirical_study`: 105, `community_repo`: 41, `community`: 25 (**82.6% non-vendor**).

### Nov 2026 Official API Pricing, Cache-Read Parity & Blended Agentic Workload

| Model | Base Input ($/MTok) | Output ($/MTok) | Cache Read ($/MTok & Mult) | 5m Cache Write | Blended 94%-Cache Agentic ($/MTok)* | Long-Context Cliff |
|---|---:|---:|---|---:|---:|---|
| **Haiku 5.5** | $0.10 | $0.50 | **$0.01** (0.1x) | $0.125 | $0.0244 (<=100K) / $0.1220 (>100K) | **5x >100K** ($0.50/$2.50/$0.05) |
| **Sonnet 5.5** | $2.00 | $10.00 | **$0.10** (0.05x) | $2.500 | $0.3940 | Flat 1M context |
| **Opus 5.5** | $4.00 | $20.00 | **$0.20** (0.05x) | $5.000 | $0.7880 | Flat 1M context |
| **Fable 5.2** | $8.00 | $40.00 | **$0.20** (0.025x) | $10.000 | $1.3880 | Flat 1M context |

*Note: Blended 94%-cache workload assumes 94% cache read + 4% 5m cache write + 2% output tokens per 1M processed tokens (matching AA Claude Code 90.2%-95.2% & OpenRouter live 92.85% Fable / 88.96% Opus cache hits). Because Fable 5.2 and Opus 5.5 share **$0.20/MTok cache reads**, true API Fable:Opus ratio narrows to ~1.68x-1.76x at 4% 5m cache writes (down to a 1.50x floor at 99% cache read / 0% write / 1% output), whereas Max/Ultra subscription meters penalize Fable ~4x due to its 50% weekly cap.*

## 1. Independent Leaderboards

### AA Claude Code Agent Index (Fable, Haiku, Opus, Sonnet; `Index` | source: `aa-claude-code`)

- **Full-Effort Frontier (all rows)**: Haiku max 29.6 @ $2.25 -> Fable low 48 @ $9.96 -> Sonnet max 56.3 @ $11.40 -> Opus max 58.2 @ $12.61 -> Fable xhigh 58.5 @ $61.88
- **Cheapest within 3.0 pts of best (58.5)**: Sonnet max (56.3 @ $11.40)
- **Dominated (never worth it here)**: Fable medium, Fable high, Fable max
- *Caveat*: Haiku 5.5 cost is provisional <=100K tier (pre->100K 5x surcharge); Fable effective cost weighted at 4.0x.

### AA Intelligence Index v5 (Fable, Haiku, Opus, Sonnet; `Index` | source: `aa-v5`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku low 18.6 @ $0.040 -> Haiku medium 24.6 @ $0.090 -> Haiku high 30 @ $0.160 -> Haiku xhigh 34.6 @ $0.250 -> Opus low 34.8 @ $0.980 -> Sonnet high 41.5 @ $1.64 -> Opus medium 48.3 @ $2.45 -> Opus high 51.8 @ $3.46 -> Opus xhigh 57.5 @ $6.05 -> Fable high 61.9 @ $36.32 -> Fable xhigh 62.2 @ $59.32
- **Full-Effort Frontier (all rows)**: Haiku low 18.6 @ $0.040 -> Haiku medium 24.6 @ $0.090 -> Haiku high 30 @ $0.160 -> Haiku xhigh 34.6 @ $0.250 -> Haiku max 36.5 @ $0.410 -> Sonnet high 41.5 @ $1.64 -> Opus medium 48.3 @ $2.45 -> Opus high 51.8 @ $3.46 -> Opus xhigh 57.5 @ $6.05 -> Opus max 59.1 @ $10.04 -> Fable high 61.9 @ $36.32 -> Fable xhigh 62.2 @ $59.32 -> Fable max 64.8 @ $106.16
- **Cheapest within 3.0 pts of best (64.8)**: Fable high (61.9 @ $36.32)
- **Dominated (never worth it here)**: Sonnet low, Sonnet medium, Opus low, Sonnet xhigh, Sonnet max, Fable low, Fable medium
- *Caveat*: Haiku 5.5 cost is provisional <=100K tier (pre->100K 5x surcharge); Fable effective cost weighted at 4.0x.

### Arca LifeSci Diamond (Opus, Opus (Arca harness); `Score (%)` | source: `lifesci-diamond`)

- **Full-Effort Frontier (all rows)**: Opus 3.6 @ $0.470 -> Opus (Arca harness) 12.7 @ $0.610
- **Cheapest within 3.0 pts of best (12.7)**: Opus (Arca harness) (12.7 @ $0.610)
- **Dominated (never worth it here)**: none

### Code Arena WebDev 3D (Fable, Opus, Sonnet; `Elo` | source: `arena-ai`)

- **Coding-Safe Frontier (excl. `max`)**: Sonnet high 1817 @ $1.29 -> Fable xhigh 1933 @ $47.32 *(partial coverage: omits `max`-only models — Full-Effort Frontier shown below)*
- **Full-Effort Frontier (all rows)**: Sonnet high 1817 @ $1.29 -> Opus max 1915 @ $8.98 -> Fable xhigh 1933 @ $47.32
- **Cheapest within 60 Elo/pts of best (1933)**: Opus max (1915 @ $8.98)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### CursorBench 4.0 (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `cursorbench-4`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku low 27.8 @ $0.080 -> Haiku medium 34.2 @ $0.170 -> Haiku high 37.5 @ $0.310 -> Haiku xhigh 45.2 @ $0.560 -> Opus medium 50 @ $2.85 -> Opus high 54.5 @ $3.87 -> Opus xhigh 56.7 @ $6.54 -> Fable xhigh 58.8 @ $71.36
- **Full-Effort Frontier (all rows)**: Haiku low 27.8 @ $0.080 -> Haiku medium 34.2 @ $0.170 -> Haiku high 37.5 @ $0.310 -> Haiku xhigh 45.2 @ $0.560 -> Haiku max 48.4 @ $1.14 -> Opus medium 50 @ $2.85 -> Opus high 54.5 @ $3.87 -> Opus xhigh 56.7 @ $6.54 -> Opus max 58.1 @ $11.88 -> Fable xhigh 58.8 @ $71.36 -> Fable max 61.3 @ $192.44
- **Cheapest within 3.0 pts of best (61.3)**: Fable xhigh (58.8 @ $71.36)
- **Dominated (never worth it here)**: Sonnet low, Sonnet medium, Sonnet high, Opus low, Sonnet xhigh, Sonnet max, Fable low, Fable medium, Fable high
- *Caveat*: Fable effective cost weighted at 4.0x.

### FrontierSWE v2 (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `frontierswe-v2`)

- **Full-Effort Frontier (all rows)**: Haiku max 43.77 @ $20.55 -> Opus max 62.33 @ $98.87 -> Fable max 69.94 @ $675.12
- **Cheapest within 3.0 pts of best (69.94)**: Fable max (69.94 @ $675.12)
- **Dominated (never worth it here)**: Sonnet max
- *Caveat*: Fable effective cost weighted at 4.0x.

### LiveBench 2.0 Coding (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `livebench-2`)

- **Full-Effort Frontier (all rows)**: Haiku max 77.6 @ $1.17 -> Opus max 87.1 @ $8.61
- **Cheapest within 3.0 pts of best (87.1)**: Opus max (87.1 @ $8.61)
- **Dominated (never worth it here)**: Sonnet max, Fable xhigh
- *Caveat*: Fable effective cost weighted at 4.0x.

### LiveBench 2.0 Long Agentic (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `livebench-2`)

- **Full-Effort Frontier (all rows)**: Haiku max 47.9 @ $16.25 -> Sonnet max 62.5 @ $69.89 -> Opus max 72.8 @ $83.92 -> Fable xhigh 82.9 @ $643.72
- **Cheapest within 3.0 pts of best (82.9)**: Fable xhigh (82.9 @ $643.72)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### LiveBench 2.0 Research (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `livebench-2`)

- **Full-Effort Frontier (all rows)**: Haiku max 84.3 @ $2.03 -> Sonnet max 88 @ $9.04 -> Opus max 88.9 @ $9.11 -> Fable xhigh 94.5 @ $53.08
- **Cheapest within 3.0 pts of best (94.5)**: Fable xhigh (94.5 @ $53.08)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### LMArena Agent Arena Overall (Fable, Haiku, Opus, Sonnet; `Score` | source: `lmarena-hf`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku high -0.004 @ $0.100 -> Sonnet high 0.079 @ $0.750 -> Opus high 0.139 @ $1.93 *(partial coverage: omits `max`-only models — Full-Effort Frontier shown below)*
- **Full-Effort Frontier (all rows)**: Haiku high -0.004 @ $0.100 -> Sonnet high 0.079 @ $0.750 -> Opus high 0.139 @ $1.93 -> Sonnet max 0.152 @ $3.95 -> Opus max 0.191 @ $5.79 -> Fable max 0.274 @ $36.60
- **Cheapest within 0.05 of best (0.274)**: Fable max (0.274 @ $36.60)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### MathArena 09/2026 ArXivMath (Fable, Opus; `Score (%)` | source: `matharena`)

- **Full-Effort Frontier (all rows)**: Opus high 82.08 @ $1.98 -> Fable max 96.23 @ $96.52
- **Cheapest within 3.0 pts of best (96.23)**: Fable max (96.23 @ $96.52)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### MathArena 10/2026 BrokenArXiv (Fable, Opus; `Score (%)` | source: `matharena`)

- **Full-Effort Frontier (all rows)**: Opus high 77.78 @ $3.26
- **Cheapest within 3.0 pts of best (77.78)**: Opus high (77.78 @ $3.26)
- **Dominated (never worth it here)**: Fable max
- *Caveat*: Fable effective cost weighted at 4.0x.

### MathArena Overall Capability (Fable, Opus; `Score (%)` | source: `matharena`)

- **Full-Effort Frontier (all rows)**: Opus high 75.34 @ $3.92 -> Fable max 82.27 @ $163.88
- **Cheapest within 3.0 pts of best (82.27)**: Fable max (82.27 @ $163.88)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### OpenRouter GPQA Diamond (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `openrouter-gpqa`)

- **Full-Effort Frontier (all rows)**: Haiku 86.63 @ $0.0041 -> Sonnet 92.83 @ $0.025 -> Fable 94.95 @ $0.337
- **Cheapest within 3.0 pts of best (94.95)**: Sonnet (92.83 @ $0.025)
- **Dominated (never worth it here)**: Opus
- *Caveat*: Fable effective cost weighted at 4.0x.

### OpenRouter Tau2-bench Airline (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `openrouter-tau2`)

- **Full-Effort Frontier (all rows)**: Haiku 72.83 @ $0.012 -> Sonnet 78.8 @ $0.159
- **Cheapest within 3.0 pts of best (78.8)**: Sonnet (78.8 @ $0.159)
- **Dominated (never worth it here)**: Opus, Fable
- *Caveat*: Fable effective cost weighted at 4.0x.

### SimpleBench (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `simplebench`)

- **Full-Effort Frontier (all rows)**: Haiku 59.2 @ $0.120 -> Sonnet 75.9 @ $1.48 -> Opus 88.4 @ $2.74 -> Fable 94.9 @ $20.60
- **Cheapest within 3.0 pts of best (94.9)**: Fable (94.9 @ $20.60)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### Terminal-Bench 4.0 (Haiku, Opus, Sonnet; `Score (%)` | source: `tbench-public`)

- **Full-Effort Frontier (all rows)**: Haiku max 40 @ $2.89 -> Opus max 64.85 @ $14.30
- **Cheapest within 3.0 pts of best (64.85)**: Opus max (64.85 @ $14.30)
- **Dominated (never worth it here)**: Sonnet max

### Terminal-Bench 4.1 (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `tbench-public`)

- **Full-Effort Frontier (all rows)**: Haiku max 40 @ $2.89 -> Opus max 65.76 @ $14.30
- **Cheapest within 3.0 pts of best (65.76)**: Opus max (65.76 @ $14.30)
- **Dominated (never worth it here)**: Sonnet max, Fable max
- *Caveat*: Fable effective cost weighted at 4.0x.

### Vals Index (Fable, Haiku, Opus, Sonnet; `Score (%)` | source: `vals-ai`)

- **Full-Effort Frontier (all rows)**: Haiku max 57.04 @ $3.18 -> Sonnet max 69.45 @ $16.18 -> Fable max 70.06 @ $71.76
- **Cheapest within 3.0 pts of best (70.06)**: Sonnet max (69.45 @ $16.18)
- **Dominated (never worth it here)**: Opus max
- *Caveat*: Fable effective cost weighted at 4.0x.

### Vending-Bench 2 (Fable, Haiku, Opus, Sonnet; `Mean Balance ($)` | source: `vending-bench-2`)

- **Full-Effort Frontier (all rows)**: Haiku $3602.46 @ $11.13 -> Sonnet $11165.28 @ $218.72
- **Cheapest within $500 of best ($11165.28)**: Sonnet ($11165.28 @ $218.72)
- **Dominated (never worth it here)**: Opus, Fable
- *Caveat*: Fable effective cost weighted at 4.0x.

## 2. Controlled Empirical Routing & Engineering Studies

### 22M-Token Defect Search (Ref 8) (Fable, Fable + Haiku 5.5 subagents, Fable + Sonnet 5.5 subagents, Haiku, Opus, Opus + Haiku 5.5 subagents, Opus + Sonnet 5.5 subagents, Sonnet; `Mean F1` | source: `anthropic-optimizing`)

- **Full-Effort Frontier (all rows)**: Haiku medium 0.577 @ $25.00 -> Opus + Haiku 5.5 subagents high 0.677 @ $47.00 -> Sonnet high 0.760 @ $103.00 -> Opus + Sonnet 5.5 subagents high 0.831 @ $139.00 -> Opus high 0.850 @ $236.00 -> Fable low 0.866 @ $1428.00 -> Fable medium 0.877 @ $1512.00 -> Fable high 0.909 @ $2252.00
- **Cheapest within 0.03 F1 of best (0.909)**: Fable high (0.909 @ $2252.00)
- **Dominated (never worth it here)**: Opus low, Opus medium, Fable + Haiku 5.5 subagents high, Fable + Sonnet 5.5 subagents high
- *Caveat*: Fable effective cost weighted at 4.0x.

### Besydr-5-OSS-Repos (Hidden Tests) (Opus, Sonnet; `Score (%)` | source: `besydr-cc-bench`)

- **Full-Effort Frontier (all rows)**: Sonnet medium 95 @ $0.420
- **Cheapest within 3.0 pts of best (95)**: Sonnet medium (95 @ $0.420)
- **Dominated (never worth it here)**: Opus medium

### DeepResearch Bench II (44 common, Ref 7) (Fable, Opus, Sonnet; `Score (%)` | source: `anthropic-optimizing`)

- **Full-Effort Frontier (all rows)**: Sonnet high 57.2 @ $1.13 -> Opus medium 59.6 @ $1.68
- **Cheapest within 3.0 pts of best (59.6)**: Sonnet high (57.2 @ $1.13)
- **Dominated (never worth it here)**: Fable low, Fable medium, Fable high
- *Caveat*: Fable effective cost weighted at 4.0x.

### Hard12-SWE (36 trials) (Haiku, Opus, Opus + Haiku 5.5 subagents, Opus low + Opus self-review; `Score (%)` | source: `ibragim-hard12`)

- **Full-Effort Frontier (all rows)**: Haiku medium 50 @ $0.370 -> Opus low 63.9 @ $0.580 -> Opus medium 83.3 @ $1.20
- **Cheapest within 3.0 pts of best (83.3)**: Opus medium (83.3 @ $1.20)
- **Dominated (never worth it here)**: Opus low + Opus self-review low, Opus + Haiku 5.5 subagents medium

### Internal 370-Task Coding (Ref 11) (Fable, Opus, Opus + Fable 5.1 advisor, Sonnet; `Score (%)` | source: `anthropic-optimizing`)

- **Full-Effort Frontier (all rows)**: Sonnet medium 62.7 @ $0.160 -> Sonnet high 77.8 @ $0.330 -> Opus medium 86.6 @ $0.840 -> Opus high 88.4 @ $1.38 -> Opus + Fable 5.1 advisor high 90.1 @ $2.92 -> Opus xhigh 91.1 @ $4.11 -> Fable high 93.5 @ $21.56
- **Cheapest within 3.0 pts of best (93.5)**: Opus xhigh (91.1 @ $4.11)
- **Dominated (never worth it here)**: Opus low, Fable low, Fable medium
- *Caveat*: Fable effective cost weighted at 4.0x.

### Managed Agents Haiku Compaction (Ref 18/25) (Haiku (compact 150K), Haiku (compact 90K); `Score (%)` | source: `anthropic-optimizing`)

- **Full-Effort Frontier (all rows)**: Haiku (compact 90K) 93 @ $0.082
- **Cheapest within 3.0 pts of best (93)**: Haiku (compact 90K) (93 @ $0.082)
- **Dominated (never worth it here)**: Haiku (compact 150K)

### MindTrial (98 tasks) (Fable, Opus; `Score (%)` | source: `petmal-mindtrial`)

- **Full-Effort Frontier (all rows)**: Opus xhigh 97.96 @ $0.087 -> Fable xhigh 98.98 @ $0.668
- **Cheapest within 3.0 pts of best (98.98)**: Opus xhigh (97.96 @ $0.087)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### Monorepo-52-Runs (Fable, Opus; `Score (%)` | source: `paddo-fable-vs-opus`)

- **Full-Effort Frontier (all rows)**: Opus medium 84.6 @ $1.51
- **Cheapest within 3.0 pts of best (84.6)**: Opus medium (84.6 @ $1.51)
- **Dominated (never worth it here)**: Fable medium
- *Caveat*: Fable effective cost weighted at 4.0x.

### Monorepo-6-Changes (20 runs) (Opus, Sonnet; `Score (%)` | source: `paddo-effort-sweep`)

- **Coding-Safe Frontier (excl. `max`)**: Sonnet low 50 @ $0.420 -> Sonnet medium 55 @ $0.590 -> Opus medium 65 @ $2.21
- **Full-Effort Frontier (all rows)**: Sonnet low 50 @ $0.420 -> Sonnet medium 55 @ $0.590 -> Opus medium 65 @ $2.21
- **Cheapest within 3.0 pts of best (65)**: Opus medium (65 @ $2.21)
- **Dominated (never worth it here)**: Opus low, Sonnet high, Opus high, Sonnet xhigh, Opus xhigh, Opus max, Sonnet max
- *Caveat*: Sonnet 5.5 cost in this chart predates the Oct 7 cache-read halving ($0.20->$0.10).

### Monorepo-Hidden-Bug-Review (4 runs) (Fable, Opus; `Score (%)` | source: `paddo-fable-vs-opus`)

- **Full-Effort Frontier (all rows)**: Opus medium 25 @ $0.500 -> Fable medium 100 @ $4.84
- **Cheapest within 3.0 pts of best (100)**: Fable medium (100 @ $4.84)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

### SWE-bench Pro Subset (463 tasks, Ref 3) (Fable, Opus; `Score (%)` | source: `anthropic-optimizing`)

- **Full-Effort Frontier (all rows)**: Opus medium 93.1 @ $0.220 -> Opus high 95.5 @ $0.300 -> Opus xhigh 96.5 @ $0.750
- **Cheapest within 3.0 pts of best (96.5)**: Opus high (95.5 @ $0.300)
- **Dominated (never worth it here)**: Fable low, Fable high
- *Caveat*: Fable effective cost weighted at 4.0x.

### SWE-bench Pro Subset (478 tasks, Ref 3) (Opus, Opus (low->high escalation), Opus (medium->high escalation), Sonnet; `Score (%)` | source: `anthropic-optimizing`)

- **Full-Effort Frontier (all rows)**: Sonnet medium 80.6 @ $0.060 -> Sonnet high 87.6 @ $0.110 -> Opus (low->high escalation) 97 @ $0.170
- **Cheapest within 3.0 pts of best (97)**: Opus (low->high escalation) (97 @ $0.170)
- **Dominated (never worth it here)**: Opus low, Opus medium, Opus (medium->high escalation), Opus high, Opus xhigh

## 3. Public Model-Router Repository Proofs

### Buildbot-85p-Docs (160 errs) (Opus, Opus + 1 Haiku helper, Opus + 16 Haiku helpers, Opus + 16 Opus helpers; `Errors Found` | source: `manuele-t-claude-router`)

- **Full-Effort Frontier (all rows)**: Opus + 1 Haiku helper medium 20 @ $1.25 -> Opus + 16 Haiku helpers medium 86 @ $1.69 -> Opus + 16 Opus helpers medium 89 @ $8.12
- **Cheapest within 3.0 pts of best (89)**: Opus + 16 Haiku helpers medium (86 @ $1.69)
- **Dominated (never worth it here)**: Opus medium

### Fable-Advisor-Large-T4 (2 runs) (Fable, Fable + Opus 5.5 workers; `Score (%)` | source: `dannymac-fable-advisor`)

- **Full-Effort Frontier (all rows)**: Fable + Opus 5.5 workers medium 100 @ $10.97
- **Cheapest within 3.0 pts of best (100)**: Fable + Opus 5.5 workers medium (100 @ $10.97)
- **Dominated (never worth it here)**: Fable medium
- *Caveat*: Fable effective cost weighted at 4.0x.

### Fable-Advisor-Small-T1T3 (6 runs) (Fable, Fable + Opus 5.5 workers; `Score (%)` | source: `dannymac-fable-advisor`)

- **Full-Effort Frontier (all rows)**: Fable medium 100 @ $2.87
- **Cheapest within 3.0 pts of best (100)**: Fable medium (100 @ $2.87)
- **Dominated (never worth it here)**: Fable + Opus 5.5 workers medium
- *Caveat*: Fable effective cost weighted at 4.0x.

### Jev-Hard-Sealed (40 runs) (Opus, Sonnet, Sonnet (jev-lean); `Score (%)` | source: `dominicrico-jev-router`)

- **Full-Effort Frontier (all rows)**: Sonnet medium 95 @ $0.062 -> Sonnet (jev-lean) medium 97.5 @ $0.064
- **Cheapest within 3.0 pts of best (97.5)**: Sonnet medium (95 @ $0.062)
- **Dominated (never worth it here)**: Opus medium

## 4. Community Practitioner Field Benchmarks

### BookingSite-40-Playwright (7 runs) (Sonnet, Sonnet + 4 subagents; `Score (%)` | source: `reddit-1xuqnnc`)

- **Full-Effort Frontier (all rows)**: Sonnet medium 100 @ $0.810
- **Cheapest within 3.0 pts of best (100)**: Sonnet medium (100 @ $0.810)
- **Dominated (never worth it here)**: Sonnet + 4 subagents medium

### Real-Project-CodeSearch (48 files) (Haiku, Opus, Sonnet; `Score (%)` | source: `reddit-1x1nsaz`)

- **Full-Effort Frontier (all rows)**: Haiku high 91.7 @ $0.440 -> Opus high 93.8 @ $6.17
- **Cheapest within 3.0 pts of best (93.8)**: Haiku high (91.7 @ $0.440)
- **Dominated (never worth it here)**: Sonnet high

### SourceGit-OneShot-Feature (Fable, Opus, Sonnet; `Score (0-5)` | source: `reddit-1xyp4pt`)

- **Full-Effort Frontier (all rows)**: Sonnet medium 3.67 @ $1.98 -> Opus medium 3.92 @ $5.15 -> Fable medium 4.08 @ $17.08
- **Cheapest within 0.25 pts of best (4.08)**: Opus medium (3.92 @ $5.15)
- **Dominated (never worth it here)**: none
- *Caveat*: Fable effective cost weighted at 4.0x.

## 5. Vendor Cost Curves (Anthropic Launch Charts & System Cards)

### AA-Briefcase v1.1 (Opus, Sonnet; `Elo` | source: `anthropic-sonnet-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Sonnet low 1264 @ $0.869 -> Opus low 1285 @ $1.15 -> Sonnet medium 1461 @ $1.64 -> Sonnet high 1634 @ $3.95 -> Opus medium 1642 @ $4.40 -> Opus high 1705 @ $6.27 -> Sonnet xhigh 1746 @ $9.63 -> Opus xhigh 1780 @ $12.27
- **Full-Effort Frontier (all rows)**: Sonnet low 1264 @ $0.869 -> Opus low 1285 @ $1.15 -> Sonnet medium 1461 @ $1.64 -> Sonnet high 1634 @ $3.95 -> Opus medium 1642 @ $4.40 -> Opus high 1705 @ $6.27 -> Sonnet xhigh 1746 @ $9.63 -> Opus xhigh 1780 @ $12.27 -> Opus max 1822 @ $21.05
- **Cheapest within 60 Elo/pts of best (1822)**: Opus xhigh (1780 @ $12.27)
- **Dominated (never worth it here)**: Sonnet max
- *Caveat*: Sonnet 5.5 cost in this chart predates the Oct 7 cache-read halving ($0.20->$0.10).

### AutomationBench (Fable, Opus; `Pass rate (%)` | source: `anthropic-opus-5-5, anthropic-sc-fable-5-2`)

- **Coding-Safe Frontier (excl. `max`)**: Opus low 23.3 @ $0.500 -> Opus medium 28.6 @ $0.640 -> Opus high 32 @ $0.700 -> Opus xhigh 34.4 @ $0.860 -> Fable low 39.7 @ $5.20
- **Full-Effort Frontier (all rows)**: Opus low 23.3 @ $0.500 -> Opus medium 28.6 @ $0.640 -> Opus high 32 @ $0.700 -> Opus xhigh 34.4 @ $0.860 -> Opus max 40 @ $1.37 -> Fable max 51.4 @ $18.56
- **Cheapest within 3.0 pts of best (51.4)**: Fable max (51.4 @ $18.56)
- **Dominated (never worth it here)**: Fable low
- *Caveat*: Fable effective cost weighted at 4.0x.

### BenchCAD 2.1 (with tools) (Fable, Opus; `Score (0-100)` | source: `anthropic-fable-5-2`)

- **Coding-Safe Frontier (excl. `max`)**: Opus low 6.3 @ $0.031 -> Opus medium 19.1 @ $1.11 -> Opus high 29.7 @ $2.57 -> Opus xhigh 54.5 @ $8.91 -> Fable high 61 @ $39.97 -> Fable xhigh 74.1 @ $92.92
- **Full-Effort Frontier (all rows)**: Opus low 6.3 @ $0.031 -> Opus medium 19.1 @ $1.11 -> Opus high 29.7 @ $2.57 -> Opus xhigh 54.5 @ $8.91 -> Opus max 65.3 @ $19.86 -> Fable xhigh 74.1 @ $92.92 -> Fable max 83.5 @ $203.08
- **Cheapest within 3.0 pts of best (83.5)**: Fable max (83.5 @ $203.08)
- **Dominated (never worth it here)**: Fable low, Fable medium, Fable high
- *Caveat*: Fable effective cost weighted at 4.0x.

### Chartography (no tools) (Fable, Opus; `Score (%)` | source: `anthropic-fable-5-2`)

- **Coding-Safe Frontier (excl. `max`)**: Opus low 57 @ $0.021 -> Opus medium 59 @ $0.025 -> Opus high 59.2 @ $0.032 -> Opus xhigh 62.4 @ $0.082 -> Fable low 64.2 @ $0.124 -> Fable medium 66.4 @ $0.140 -> Fable high 69.8 @ $0.270 -> Fable xhigh 71.4 @ $0.603
- **Full-Effort Frontier (all rows)**: Opus low 57 @ $0.021 -> Opus medium 59 @ $0.025 -> Opus high 59.2 @ $0.032 -> Opus xhigh 62.4 @ $0.082 -> Fable low 64.2 @ $0.124 -> Fable medium 66.4 @ $0.140 -> Fable high 69.8 @ $0.270 -> Fable xhigh 71.4 @ $0.603 -> Fable max 73.4 @ $3.00
- **Cheapest within 3.0 pts of best (73.4)**: Fable xhigh (71.4 @ $0.603)
- **Dominated (never worth it here)**: Opus max
- *Caveat*: Fable effective cost weighted at 4.0x.

### CursorBench 4.0 (Opus, Sonnet; `Score (%)` | source: `anthropic-sonnet-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Sonnet low 35.8 @ $0.500 -> Sonnet medium 39.2 @ $0.700 -> Opus low 43.7 @ $1.17 -> Sonnet high 47.8 @ $1.67 -> Opus medium 52.5 @ $2.91 -> Sonnet xhigh 53.1 @ $3.88 -> Opus high 56 @ $3.97
- **Full-Effort Frontier (all rows)**: Sonnet low 35.8 @ $0.500 -> Sonnet medium 39.2 @ $0.700 -> Opus low 43.7 @ $1.17 -> Sonnet high 47.8 @ $1.67 -> Opus medium 52.5 @ $2.91 -> Sonnet xhigh 53.1 @ $3.88 -> Opus high 56 @ $3.97 -> Opus max 57.8 @ $13.43
- **Cheapest within 3.0 pts of best (57.8)**: Opus high (56 @ $3.97)
- **Dominated (never worth it here)**: Opus xhigh, Sonnet max
- *Caveat*: Sonnet 5.5 cost in this chart predates the Oct 7 cache-read halving ($0.20->$0.10).

### FrontierCode 2.0 (Fable, Opus; `Score (%)` | source: `anthropic-fable-5-2`)

- **Coding-Safe Frontier (excl. `max`)**: Opus low 14.72 @ $0.746 -> Opus medium 30.1 @ $1.70 -> Opus high 34.53 @ $2.42 -> Opus xhigh 43.38 @ $5.18 -> Fable high 45.29 @ $26.88 -> Fable xhigh 49.11 @ $56.76
- **Full-Effort Frontier (all rows)**: Opus low 14.72 @ $0.746 -> Opus medium 30.1 @ $1.70 -> Opus high 34.53 @ $2.42 -> Opus xhigh 43.38 @ $5.18 -> Opus max 45.45 @ $12.82 -> Fable xhigh 49.11 @ $56.76
- **Cheapest within 3.0 pts of best (49.11)**: Fable xhigh (49.11 @ $56.76)
- **Dominated (never worth it here)**: Fable low, Fable medium, Fable high, Fable max
- *Caveat*: Fable effective cost weighted at 4.0x.

### FrontierCode v1.1, main set (Opus, Sonnet; `Score (%)` | source: `anthropic-sonnet-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Sonnet low 29.3 @ $0.194 -> Sonnet medium 36.5 @ $0.236 -> Opus low 47.3 @ $0.404 -> Sonnet high 49.4 @ $0.417 -> Opus medium 54.6 @ $0.802
- **Full-Effort Frontier (all rows)**: Sonnet low 29.3 @ $0.194 -> Sonnet medium 36.5 @ $0.236 -> Opus low 47.3 @ $0.404 -> Sonnet high 49.4 @ $0.417 -> Opus medium 54.6 @ $0.802
- **Cheapest within 3.0 pts of best (54.6)**: Opus medium (54.6 @ $0.802)
- **Dominated (never worth it here)**: Opus high, Sonnet xhigh, Opus xhigh, Opus max, Sonnet max
- *Caveat*: Sonnet 5.5 cost in this chart predates the Oct 7 cache-read halving ($0.20->$0.10).

### GDPval-AA v2.1 (Haiku, Opus, Sonnet; `Elo` | source: `anthropic-haiku-5-5, anthropic-opus-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku low 1125 @ $0.012 -> Haiku medium 1277 @ $0.030 -> Haiku high 1420 @ $0.089 -> Haiku xhigh 1513 @ $0.267 -> Sonnet high 1551 @ $0.618 -> Opus medium 1576 @ $0.856 -> Opus high 1692 @ $1.54 -> Sonnet xhigh 1731 @ $1.88 -> Opus xhigh 1820 @ $4.21
- **Full-Effort Frontier (all rows)**: Haiku low 1125 @ $0.012 -> Haiku medium 1277 @ $0.030 -> Haiku high 1420 @ $0.089 -> Haiku xhigh 1513 @ $0.267 -> Sonnet high 1551 @ $0.618 -> Opus medium 1576 @ $0.856 -> Haiku max 1620 @ $0.866 -> Opus high 1692 @ $1.54 -> Sonnet xhigh 1731 @ $1.88 -> Opus xhigh 1820 @ $4.21 -> Sonnet max 1840 @ $6.78 -> Opus max 1846 @ $8.92
- **Cheapest within 60 Elo/pts of best (1846)**: Opus xhigh (1820 @ $4.21)
- **Dominated (never worth it here)**: Opus low, Sonnet low, Sonnet medium

### Humanity's Last Exam (no tools) (Haiku, Sonnet; `Score (%)` | source: `anthropic-haiku-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku low 30.9 @ $0.0033 -> Haiku medium 35.5 @ $0.0069 -> Haiku high 39.7 @ $0.020 -> Sonnet low 41.4 @ $0.029 -> Sonnet medium 43.2 @ $0.033 -> Haiku xhigh 44.1 @ $0.065 -> Sonnet high 47.9 @ $0.077 -> Sonnet xhigh 53 @ $0.201
- **Full-Effort Frontier (all rows)**: Haiku low 30.9 @ $0.0033 -> Haiku medium 35.5 @ $0.0069 -> Haiku high 39.7 @ $0.020 -> Sonnet low 41.4 @ $0.029 -> Sonnet medium 43.2 @ $0.033 -> Haiku xhigh 44.1 @ $0.065 -> Sonnet high 47.9 @ $0.077 -> Sonnet xhigh 53 @ $0.201 -> Sonnet max 56.9 @ $0.895
- **Cheapest within 3.0 pts of best (56.9)**: Sonnet max (56.9 @ $0.895)
- **Dominated (never worth it here)**: Haiku max

### Humanity's Last Exam (with tools) (Fable, Opus; `Score (%)` | source: `anthropic-fable-5-2`)

- **Coding-Safe Frontier (excl. `max`)**: Opus low 57.4 @ $0.075 -> Opus medium 63 @ $0.172 -> Opus high 63.9 @ $0.295 -> Opus xhigh 66.4 @ $0.689 -> Fable low 68.4 @ $0.741 -> Fable medium 68.6 @ $0.832 -> Fable high 71.5 @ $2.51 -> Fable xhigh 73.4 @ $5.92
- **Full-Effort Frontier (all rows)**: Opus low 57.4 @ $0.075 -> Opus medium 63 @ $0.172 -> Opus high 63.9 @ $0.295 -> Opus xhigh 66.4 @ $0.689 -> Fable low 68.4 @ $0.741 -> Fable medium 68.6 @ $0.832 -> Fable high 71.5 @ $2.51 -> Fable xhigh 73.4 @ $5.92 -> Fable max 74.2 @ $18.04
- **Cheapest within 3.0 pts of best (74.2)**: Fable high (71.5 @ $2.51)
- **Dominated (never worth it here)**: Opus max
- *Caveat*: Fable effective cost weighted at 4.0x.

### OSWorld 2.1 (offline subset) (Haiku, Sonnet; `Partial-credit score (%)` | source: `anthropic-haiku-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku low 42 @ $0.070 -> Haiku medium 53.3 @ $0.126 -> Haiku high 61.3 @ $0.183 -> Haiku xhigh 67.6 @ $0.279 -> Sonnet high 73.2 @ $1.38 -> Sonnet xhigh 81.1 @ $2.22
- **Full-Effort Frontier (all rows)**: Haiku low 42 @ $0.070 -> Haiku medium 53.3 @ $0.126 -> Haiku high 61.3 @ $0.183 -> Haiku xhigh 67.6 @ $0.279 -> Haiku max 72.4 @ $0.611 -> Sonnet high 73.2 @ $1.38 -> Sonnet xhigh 81.1 @ $2.22 -> Sonnet max 83.9 @ $5.73
- **Cheapest within 3.0 pts of best (83.9)**: Sonnet xhigh (81.1 @ $2.22)
- **Dominated (never worth it here)**: Sonnet low, Sonnet medium

### Terminal-Bench 4.0 (Haiku, Opus, Sonnet; `Score (%)` | source: `anthropic-haiku-5-5, anthropic-sonnet-5-5`)

- **Coding-Safe Frontier (excl. `max`)**: Haiku low 12.7 @ $0.424 -> Sonnet low 20 @ $0.621 -> Sonnet medium 28.8 @ $0.680 -> Opus low 38.5 @ $1.29 -> Sonnet high 43 @ $1.46 -> Opus medium 57.6 @ $2.94 -> Opus high 64.2 @ $3.88 -> Opus xhigh 66.4 @ $7.35
- **Full-Effort Frontier (all rows)**: Haiku low 12.7 @ $0.424 -> Sonnet low 20 @ $0.621 -> Sonnet medium 28.8 @ $0.680 -> Opus low 38.5 @ $1.29 -> Sonnet high 43 @ $1.46 -> Opus medium 57.6 @ $2.94 -> Opus high 64.2 @ $3.88 -> Opus xhigh 66.4 @ $7.35 -> Sonnet max 70.6 @ $10.44
- **Cheapest within 3.0 pts of best (70.6)**: Sonnet max (70.6 @ $10.44)
- **Dominated (never worth it here)**: Haiku medium, Haiku high, Haiku xhigh, Haiku max, Sonnet xhigh, Opus max

### WANDR (Fable, Opus; `Score (%)` | source: `anthropic-fable-5-2`)

- **Coding-Safe Frontier (excl. `max`)**: Opus low 31.2 @ $1.25 -> Opus medium 62.8 @ $11.40 -> Opus high 67.3 @ $17.31 -> Opus xhigh 71.3 @ $29.25 -> Fable low 71.4 @ $50.64 -> Fable medium 73.6 @ $62.84 -> Fable high 79.3 @ $116.80 -> Fable xhigh 80.6 @ $159.36
- **Full-Effort Frontier (all rows)**: Opus low 31.2 @ $1.25 -> Opus medium 62.8 @ $11.40 -> Opus high 67.3 @ $17.31 -> Opus xhigh 71.3 @ $29.25 -> Opus max 72.3 @ $38.68 -> Fable medium 73.6 @ $62.84 -> Fable high 79.3 @ $116.80 -> Fable xhigh 80.6 @ $159.36 -> Fable max 82.1 @ $212.44
- **Cheapest within 3.0 pts of best (82.1)**: Fable high (79.3 @ $116.80)
- **Dominated (never worth it here)**: Fable low
- *Caveat*: Fable effective cost weighted at 4.0x.

## 6. Multi-Source Cross-Validation Capability Matrix (All 4 Current Claude Models)

| Benchmark (Source, Effort) | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 | Fable 5.2 |
|---|---|---|---|---|
| AA Intelligence Index v5 (`aa-v5`, `medium`) | 24.6 ($0.090) | 30.9 ($0.780) | 48.3 ($2.45) | 56.3 ($3.80) |
| AA Intelligence Index v5 (`aa-v5`, `high`) | 30 ($0.160) | 41.5 ($1.64) | 51.8 ($3.46) | 61.9 ($9.08) |
| CursorBench 4.0 (`cursorbench-4`, `high`) | 37.5% ($0.310) | 43.8% ($1.41) | 54.5% ($3.87) | 56.5% ($10.51) |
| AA SWE-Atlas-QnA (`aa-claude-code`, `max` / Fable `med`) | 33.9% `max` | 64.2% `max` | 65.9% `max` | 63.7% `medium` |
| Ramp SWE-bench v2.1 Native CC (`ramp-swebench-v2`, `high`) | 57.4% | 63.2% | 67.8% | 73.4% |
| Ramp SWE-bench v2.0 Bash-Only (`ramp-swebench-v2`, `high`) | 52.8% | 57.6% | 71.2% | 73% |
| LiveBench 2.0 Delegated Ops (`livebench-2`, `max`/Fable `xhigh`) | 6.8% `max` | 13.8% `max` | 33% `max` | 73.8% `xhigh` |
| LiveBench 2.0 Coding (`livebench-2`, `max`/Fable `xhigh`) | 77.6% ($1.17) `max` | 77.2% ($6.26) `max` | 87.1% ($8.61) `max` | 79.2% ($13.89) `xhigh` |
| Terminal-Bench 4.1 (`tbench-public`, `max`) | 40% ($2.89) | 63.94% ($22.22) | 65.76% ($14.30) | 65.76% ($49.98) |
| FrontierSWE v2 (`frontierswe-v2`, `max`) | 43.77% ($20.55) | 61.89% ($110.45) | 62.33% ($98.87) | 69.94% ($168.78) |
| Vals Code Migration v1.1 (`vals-ai`, `max`) | 52.36% | 86.88% | 81.01% | 83.27% |
| Vals SRE Bench (`vals-ai`, `max`) | 5.72% | 30.15% | 33.59% | — |
| Vals SWE-bench Multimodal (`vals-ai`, `max`) | 43.96% | 58.33% | 70.21% | 62.29% |
| Vending-Bench 2 (`vending-bench-2`, `default`) | $3602.46 ($11.13) | $11165.28 ($218.72) | $9235.25 ($475.93) | $9628.48 ($731.42) |
| OpenRouter Tau2-bench Airline (`openrouter-tau2`, `default`) | 72.83% ($0.012) | 78.8% ($0.159) | 75.33% ($0.340) | 68% ($0.791) |
| Epoch SimpleQA Verified (`epoch-ai`, `max`) | 24% | 47% | 72% | 94% |
| Epoch WeirdML v3 (`epoch-ai`, `xhigh`) | 11.7% | 19.9% | 31.2% | 43.1% |
| SimpleBench (`simplebench`, `unspecified`) | 59.2% ($0.120) | 75.9% ($1.48) | 88.4% ($2.74) | 94.9% ($5.15) |
| LMArena Agent Steerability (`lmarena-hf`, `max` / Haiku `high`) | 0.010 `high` | 0.151 `max` | 0.179 `max` | 0.242 `max` |
| LMArena Agent Tool Efficiency (`lmarena-hf`, `max` / Haiku `high`) | 1162.5 `high` | 1219.71 `max` | 1236.97 `max` | 1229.43 `max` |
| Design Arena Website Direct (`design-arena`, `default`) | 1247 Elo | 1309 Elo | 1323 Elo | 1351 Elo |
| 22M-Token Defect Search (`anthropic-optimizing`, `high`/Haiku `med`) | 0.577 F1 ($25.00) `medium` | 0.760 F1 ($103.00) `high` | 0.850 F1 ($236.00) `high` | 0.909 F1 ($563.00) `high` |
| OpenRouter 30d Cache Hit Rate (`openrouter-telemetry`, `default`) | 57.81% | 77.86% | 88.96% | 92.85% |

## 7. Automated Empirical Effort-Scaling & Anti-Pattern Deltas (Computed Directly from `points.csv`)

| Empirical Phenomenon | Baseline Config | Comparison / Trap Config | Measured Delta | Source |
|---|---|---|---|---|
| Opus 5.5 `low` agentic cliff (22M-tok defect search) | Opus medium: 0.827 | Opus low: 0.489 | -0.338 F1 (cost $200.00 -> $38.00, 0.19x) | `anthropic-optimizing` |
| Opus 5.5 `low` coding cliff (AA FrontierCode 2.0) | Opus medium: 33.1 | Opus low: 15.8 | -17.30 pts | `aa-v5` |
| Opus 5.5 `low` SWE cliff (Hard12) | Opus medium: 83.3 | Opus low: 63.9 | -19.40 pts (cost $1.20 -> $0.580, 0.48x) | `ibragim-hard12` |
| Fable 5.2 `max` coding regression (AA Claude Code) | Fable xhigh: 58.5 | Fable max: 55.7 | -2.80 pts (cost $15.47 -> $44.22, 2.86x) | `aa-claude-code` |
| Fable 5.2 `max` timeout regression (ARC-AGI-3 Std) | Fable xhigh: 81.2 | Fable max: 65.7 | -15.50 pts | `arc-agi` |
| Fable 5.2 `max` LiveBench 2.0 regression | Fable xhigh: 84.9 | Fable max: 84.2 | -0.70 pts | `livebench-2` |
| Sonnet 5.5 `max` LiveBench 1.0 regression | Sonnet xhigh: 77.75 | Sonnet max: 75.67 | -2.08 pts | `livebench-1` |
| Sonnet 5.5 `max` costlier than Opus `max` (TB 4.1) | Opus max: 65.76 | Sonnet max: 63.94 | -1.82 pts (cost $14.30 -> $22.22, 1.55x) | `tbench-public` |
| Haiku vs Sonnet digestion subagents (22M-tok defect search) | Opus + Sonnet 5.5 subagents high: 0.831 | Opus + Haiku 5.5 subagents high: 0.677 | -0.154 F1 (cost $139.00 -> $47.00, 0.34x) | `anthropic-optimizing` |
| Haiku subagent coding degradation (Hard12) | Opus medium: 83.3 | Opus + Haiku 5.5 subagents medium: 66.7 | -16.60 pts (cost $1.20 -> $1.74, 1.45x) | `ibragim-hard12` |
| Checkable `Opus low -> high` escalation vs fixed `high` | Opus high: 95.3 | Opus (low->high escalation): 97 | +1.70 pts (cost $0.290 -> $0.170, 0.59x) | `anthropic-optimizing` |
| Mid-session `/model` switch cache-bust tax (`jev-router`) | Opus medium: 1.000 | Jev-Router (stickiness off): 1.420 | 1.00x ($0.476) -> 1.42x ($0.678) (**+42% cost**) | `dominicrico-jev-router` |
| Small-task 4-subagent overhead tax (`1xuqnnc`, 35 runs) | Sonnet medium: 100 | Sonnet + 4 subagents medium: 100 | +0.00 pts (cost $0.810 -> $1.31, 1.62x) | `reddit-1xuqnnc` |
| Haiku >100K 5x cliff in live Claude Code sessions (OpenRouter) | Haiku: 0.028 | Haiku: 0.572 | $0.028 -> $0.572 (**20.36x**!) | `openrouter-telemetry` |
| Fable 5.2 1M context-counter lift (ProgramBench) | Fable max: 85.6 | Fable max: 91.6 | +6.00 pts | `anthropic-sc-fable-5-2` |

## 8. Trust-Weight Sensitivity & Stability Check (Within-Benchmark Normalized)

*Methodology: To prevent incomparable scales (Elo vs % vs F1 vs USD) from distorting cross-source aggregation and prevent single low-trust community points from hijacking numeric frontier picks, every higher-is-better capability benchmark comparing >=2 canonical Claude models (excluding operational telemetry such as `Cache Hit (%)` and unifying Anthropic launch charts + System Cards under `anthropic-vendor` so shared benchmarks share one scale) is normalized within-benchmark onto `[0, 1]` via min-max scaling BEFORE computing provenance-weighted means using `routing-inputs.json:trust_weights` (`independent=1.00`, `empirical_study=1.00`, `vendor=0.85`, `community_repo=0.55`, `community=0.25`). All Spearman `rho` statistics use exact tie-aware midranks (Pearson correlation on midranks).*

### 8.1 Provenance Effective Weight Share Across Normalized Benchmarks

| Provenance Grade | Benchmarks Normalized | Trust Weight | Trust-Weighted Share (%) | Independent-Only Share (%) | Unweighted Share (%) |
|---|---:|---:|---:|---:|---:|
| `independent` | 131 | 1.00 | 77.1% | 100.0% | 74.0% |
| `empirical_study` | 12 | 1.00 | 7.1% | 0.0% | 6.8% |
| `vendor` | 30 | 0.85 | 15.0% | 0.0% | 16.9% |
| `community_repo` | 1 | 0.55 | 0.3% | 0.0% | 0.6% |
| `community` | 3 | 0.25 | 0.4% | 0.0% | 1.7% |

### 8.2 Model Capability Composite (177 Within-Benchmark Normalized Series)

| Model | Trust-Weighted Score (Rank, n) | Independent-Only Score (Rank, n) | Unweighted Score (Rank, n) |
|---|---|---|---|
| **Fable 5.2** | **0.9094** (#1, n=149) | 0.9158 (#1, n=118) | 0.9113 (#1, n=149) |
| **Opus 5.5** | **0.7010** (#2, n=169) | 0.7086 (#2, n=123) | 0.7018 (#2, n=169) |
| **Sonnet 5.5** | **0.5443** (#3, n=152) | 0.5628 (#3, n=118) | 0.5367 (#3, n=152) |
| **Haiku 5.5** | **0.0263** (#4, n=131) | 0.0288 (#4, n=111) | 0.0259 (#4, n=131) |

- **Trust-Weighted vs. Independent-Only**: Spearman `rho = 1.0000`, Pairwise Concordance `6/6 (100.0%)` — **Rank flips**: **NONE (0 rank flips — exact ordinal match)**.
- **Trust-Weighted vs. Unweighted**: Spearman `rho = 1.0000`, Pairwise Concordance `6/6 (100.0%)` — **Rank flips**: **NONE (0 rank flips — exact ordinal match)**.

### 8.3 Coding-Safe Effort-Tier Stability (16 Pairs Evaluated Across >=5 Independent Effort-Sweep Benchmarks)

| `(Model, Effort)` Tier | Trust-Weighted (Rank, n) | Independent-Only (Rank, n) | Unweighted (Rank, n) |
|---|---|---|---|
| Fable 5.2 (xhigh) | **0.9667** (#1, n=32) | 0.9600 (#1, n=26) | 0.9675 (#1, n=32) |
| Fable 5.2 (high) | **0.8790** (#2, n=40) | 0.8761 (#3, n=31) | 0.8792 (#2, n=40) |
| Opus 5.5 (xhigh) | **0.8648** (#3, n=42) | 0.8893 (#2, n=26) | 0.8624 (#3, n=42) |
| Fable 5.2 (medium) | **0.8138** (#4, n=33) | 0.8642 (#4, n=24) | 0.8144 (#4, n=33) |
| Opus 5.5 (high) | **0.7956** (#5, n=53) | 0.8273 (#5, n=36) | 0.7945 (#5, n=53) |
| Fable 5.2 (low) | **0.7431** (#6, n=34) | 0.7965 (#6, n=24) | 0.7405 (#6, n=34) |
| Opus 5.5 (medium) | **0.6996** (#7, n=42) | 0.7392 (#7, n=23) | 0.6924 (#7, n=42) |
| Sonnet 5.5 (xhigh) | **0.6683** (#8, n=40) | 0.6622 (#8, n=31) | 0.6750 (#8, n=40) |
| Sonnet 5.5 (high) | **0.5023** (#9, n=51) | 0.4778 (#10, n=38) | 0.4988 (#9, n=51) |
| Haiku 5.5 (xhigh) | **0.3845** (#10, n=33) | 0.3469 (#11, n=28) | 0.3901 (#10, n=33) |
| Opus 5.5 (low) | **0.3758** (#11, n=38) | 0.4815 (#9, n=22) | 0.3664 (#11, n=38) |
| Sonnet 5.5 (medium) | **0.3028** (#12, n=36) | 0.2999 (#12, n=24) | 0.3000 (#12, n=36) |
| Sonnet 5.5 (low) | **0.1991** (#13, n=33) | 0.2065 (#13, n=24) | 0.1992 (#13, n=33) |
| Haiku 5.5 (high) | **0.1946** (#14, n=44) | 0.1661 (#14, n=38) | 0.1959 (#14, n=44) |
| Haiku 5.5 (medium) | **0.1609** (#15, n=31) | 0.1492 (#15, n=24) | 0.1632 (#15, n=31) |
| Haiku 5.5 (low) | **0.0112** (#16, n=29) | 0.0132 (#16, n=24) | 0.0110 (#16, n=29) |

- **Trust-Weighted vs. Independent-Only**: Spearman `rho = 0.9882`, Pairwise Concordance `117/120 (97.5%)` — **Rank flips**: Fable 5.2 (high) (#2->#3) vs Opus 5.5 (xhigh) (#3->#2); Haiku 5.5 (xhigh) (#10->#11) vs Opus 5.5 (low) (#11->#9); Opus 5.5 (low) (#11->#9) vs Sonnet 5.5 (high) (#9->#10).
- **Trust-Weighted vs. Unweighted**: Spearman `rho = 1.0000`, Pairwise Concordance `120/120 (100.0%)` — **Rank flips**: **NONE (0 rank flips)**.

### 8.4 Cost-Weighted Pareto Frontier Presence & Near-Best Ceiling Win Share at `fable_weight = 4.0x`

*Model-Preservation Rule (46 canonical multi-model Pareto benchmarks; 33 full coding-safe sweeps + 13 mixed/`max`-only leaderboards): `max`-effort rows are excluded ONLY when every canonical model evaluated on that benchmark also has non-`max` rows. Whenever any competing model only has a `max` row (e.g., `LMArena Agent Arena Overall`, `Code Arena WebDev 3D`, `AA Claude Code`, `Terminal-Bench 4.1`, `FrontierSWE v2`), all canonical rows are preserved so no model is silently expunged and Section 8.4 remains 100% consistent with Sections 1–5 winners.*

#### 8.4a Cost-Weighted Pareto Frontier Presence % (Cost-Quality Envelope Coverage)

| Model | Trust-Weighted Frontier % (Rank) | Independent-Only Frontier % (Rank) | Unweighted Frontier % (Rank) |
|---|---|---|---|
| **Opus 5.5** | **82.8%** (#1) | 78.9% (#1= (tie, mid 1.5)) | 82.6% (#1) |
| **Sonnet 5.5** | **56.4%** (#2) | 57.9% (#4) | 56.5% (#2) |
| **Fable 5.2** | **53.1%** (#3) | 68.4% (#3) | 52.2% (#3) |
| **Haiku 5.5** | **49.0%** (#4) | 78.9% (#1= (tie, mid 1.5)) | 47.8% (#4) |

- **Frontier Presence Trust-Weighted vs. Independent-Only**: Spearman `rho = -0.1054`, Pairwise Concordance `2/6 (33.3%)` — **Rank flips**: Fable 5.2 (#3->#3) vs Sonnet 5.5 (#2->#4); Fable 5.2 (#3->#3) vs Haiku 5.5 (#4->#1.5 (tie)); Opus 5.5 (#1->#1.5 (tie)) vs Haiku 5.5 (#4->#1.5 (tie)); Sonnet 5.5 (#2->#4) vs Haiku 5.5 (#4->#1.5 (tie)).
- **Frontier Presence Trust-Weighted vs. Unweighted**: Spearman `rho = 1.0000`, Pairwise Concordance `6/6 (100.0%)` — **Rank flips**: **NONE (0 rank flips)**.

#### 8.4b Near-Best Ceiling Win Share % (Cheapest Model Within Metric Tolerance of Peak Score)

| Model | Trust-Weighted Win % (Rank / Frontier %) | Independent-Only Win % (Rank / Frontier %) | Unweighted Win % (Rank / Frontier %) |
|---|---|---|---|
| **Opus 5.5** | **37.5%** (#1 / 82.8%) | 31.6% (#2 / 78.9%) | 37.0% (#1 / 82.6%) |
| **Fable 5.2** | **35.9%** (#2 / 53.1%) | 42.1% (#1 / 68.4%) | 34.8% (#2 / 52.2%) |
| **Sonnet 5.5** | **26.0%** (#3 / 56.4%) | 26.3% (#3 / 57.9%) | 26.1% (#3 / 56.5%) |
| **Haiku 5.5** | **0.6%** (#4 / 49.0%) | 0.0% (#4 / 78.9%) | 2.2% (#4 / 47.8%) |

- **Near-Best Win-Share Trust-Weighted vs. Independent-Only**: Spearman `rho = 0.8000`, Pairwise Concordance `5/6 (83.3%)` — **Rank flips**: Fable 5.2 (#2->#1) vs Opus 5.5 (#1->#2).
- **Near-Best Win-Share Trust-Weighted vs. Unweighted**: Spearman `rho = 1.0000`, Pairwise Concordance `6/6 (100.0%)` — **Rank flips**: **NONE (0 rank flips)**.
- **Community Guardrail Discipline**: Low-trust `community` rows (0.4% effective weight) and `community_repo` rows (0.3% effective weight) cannot hijack numeric frontier rankings; convergent practitioner findings are preserved separately as explicit guardrails and tie-breakers in `evidence/community-synthesis.md` and `routing-inputs.json:anti_patterns`.

## 9. Methodology Caveats & Explicit Data Gaps

- **Mythos 5.2 Excluded from General Frontiers**: `claude-mythos-5-2` (vetted Cyber/Bio Verification orgs only) is retained in `evidence/points.csv` for auditability but excluded from general-account Pareto tables.
- **Lower-Is-Better & Non-Capability Telemetry Separated**: Error, hallucination, refusal, IPI ASR, slop, quota-burn, cost-only metrics, and operational telemetry (`Cache Hit (%)`) are validated in `points.csv` for pricing/economics citations and never fed into higher-is-better capability composites or Pareto maximization.
- **No Suite-Average Cost Leakage**: On `aa-v5`, `aa-claude-code`, and `lmarena-hf`, overall suite/session `cost_usd`/`time_min`/`out_tokens` appear ONLY on the composite/overall index rows (`AA Intelligence Index v5`, `AA Claude Code Agent Index`, `LMArena Agent Arena Overall`), never duplicated onto individual sub-benchmarks or sub-splits.
- **Provisional Haiku & Pre-Oct-7 Sonnet Costs**: Artificial Analysis Haiku 5.5 costs reflect <=100K pricing (understating >100K workloads); Sep 28 Sonnet 5.5 vendor charts reflect pre-Oct-7 $0.20 cache reads (updated to $0.10 in Oct 7 charts and live CursorBench 4.0).
- **Undisclosed Official Subscription Weights**: Anthropic does not publish internal Pro/Max/Ultra quota formulas; `fable_weight = 4.0` (`max`) and `2.0` (sensitivity) are empirically grounded in Theo, `paddo.dev`, `1xy74hy`, `1xjiwiq`, and `what-a-task-costs-on-opus-5-5`.
- **Verified Unscored Leaderboards**: GDM-MRCRv2, LongBench v2, RULER, LiveCodeBench, BigCodeBench, Aider Polyglot, SWE-rebench, BFCL, and BrowseComp were directly inspected and confirmed unscored for Claude 5.5 / Fable 5.2 (see `evidence/sources.md` Section 4).
