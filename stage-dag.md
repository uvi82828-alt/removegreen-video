# RemoveGreen.video Stage DAG

```text
00 setup / canonical artifacts
  ├── 01 technical feasibility
  └── 02 legal/compliance design
        ↓
03 pricing + credits assertions (locked to PRD)
        ↓
04 SEO/copy freeze
        ↓
05 palette exploration A/B/C ──[USER CHOICE]──>
06 Stitch design source ───────[USER VISUAL APPROVAL]──>
        ├── 07 frontend P0
        └── 08 backend/auth/payment/AI contracts
                ↓
09 SEO + compliance + PM recheck
                ↓
10 QA and repair loop
                ↓
11 launch verification
                ↓
12 post-launch data review

P1 AI Background Generator remains a separate later branch after P0 stability.
```

Hard rules:
- Kanban is the execution source of truth.
- Tasks use parent dependencies created at creation time; no post-hoc link for core dependencies.
- Only technical feasibility and legal/compliance may run now.
- Palette and visual approval are explicit owner gates.
- QA failure blocks launch and creates a parented repair task.
