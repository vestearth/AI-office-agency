# QUICKSTART — ai-dev-office

เอกสารสั้นสำหรับเริ่มใช้ multi-agent workflow จาก CLI หรือ IDE (Grok Build / VS Code tasks)

รายละเอียดเต็ม: [README.md](README.md) · กฎ repo: [../AGENTS.md](../AGENTS.md)

---

## Prerequisites

- Ruby (สำหรับ `validate-yaml.rb`)
- สิทธิ์รันสคริปต์: `chmod +x ai-dev-office/run-agent.sh` (ถ้าจำเป็น)

---

## Flow มาตรฐาน

```bash
./ai-dev-office/run-agent.sh intake "Describe the task"
TASK_ID="TASK-<PREFIX>-NNN" # use the exact id printed by intake

# 1) เปิดงาน — สร้าง runs/<TASK-ID>/status.yaml พร้อม completion gates
./ai-dev-office/run-agent.sh open "$TASK_ID" --title "ชื่องาน" --preset staging   # หรือ --no-gates "<เหตุผล>"
```

2) ทำทีละ role ใน session ของ conductor (Claude หรือ Codex) หรือมอบหมายให้ Grok Build ตามขอบเขต: อ่าน `agents/<role>.md`,
`task.md`, `status.yaml` แล้วเขียน `runs/<TASK-ID>/<role>-output.yaml`

3) บันทึกผลของ role นั้น (รันจากโฟลเดอร์ `ai-dev-office` และหยุดทันทีที่คำสั่งใดไม่ผ่าน):

```bash
ruby validate-yaml.rb "$TASK_ID"
ruby scripts/enforce-output-contract.rb "$TASK_ID" dev
ruby scripts/sync-status-from-output.rb "$TASK_ID" dev \
  "runs/$TASK_ID/status.yaml" "runs/$TASK_ID/dev-output.yaml" "$(date +%F)" in_review
```

`run-agent.sh` ไม่รัน agent แล้ว — ดู [docs/run-agent-dispatch-retired.md](docs/run-agent-dispatch-retired.md)
ถ้าต้องการให้ทำงานเองโดยไม่ต้องเฝ้า ใช้ปุ่ม **Start task** ใน dashboard

โฟลว์ทั่วไป: `pm` → `dev`/`dev-2` → `reviewer` → (`debugger` | `devops` | `free-roam`) → `reviewer` → `done`

ถ้า task ถูก block (`phase/state: blocked`, `ready: false`) อย่าเริ่ม role ถัดไปจนกว่า upstream task จะ `done`

---

## ใครทำงานแต่ละ role

| ทาง | ใช้เมื่อ |
|------|---------|
| Conductor: Claude หรือ Codex | งานปกติ — ทำเองทั้ง task หรือแบ่งงานย่อยให้ subagent |
| Grok Build (IDE / agent) | แก้โค้ดใน workspace, งาน UI |
| Start task ใน dashboard | ให้ CLI ที่เลือกทำหนึ่ง step หรือต่อกันหลาย step แล้ว dashboard ตรวจและบันทึกผลเอง |
| Antigravity CLI | ค้นข้อมูล / second opinion |

รายละเอียด: [docs/claude.md](docs/claude.md) · [docs/codex.md](docs/codex.md) · [docs/cursor.md](docs/cursor.md) · [docs/antigravity.md](docs/antigravity.md)

หลัง clone: `./ai-dev-office/scripts/install-cursor-templates.sh` (คัดลอกจาก `templates/cursor/` → `.cursor/` บนเครื่องคุณ)

ก่อน review หรือ deploy งาน Go ให้ตรวจ dependency เอง (ไม่มีสคริปต์ไหนรันให้):

```bash
bash ai-dev-office/scripts/check-service-dependencies.sh
```

Env ที่เกี่ยวข้อง: `SHARED_LIB_POLICY` (`aligned`|`latest`|`pinned`), `GUARD_SHARED_LIB_VERSION`, `EXCLUDED_SERVICES`, `BUILD_TARGET`

อย่าทำงานพร้อมกันหลายคนบน shared files (`go.mod`, `.proto`, generated proto, `shared-lib/**`)

---

## Status & Operator Helpers

```bash
# สรุปสถานะ (read-only) — รองรับ TASK-<PREFIX>-NNN, TASK-PKG-NNN และ TASK-NNN (legacy)
./ai-dev-office/run-agent.sh status
./ai-dev-office/run-agent.sh status "$TASK_ID"

# ช่วยก่อน/หลัง workflow (verify/cleanup ไม่แก้ runtime files; intake จะ
# rebase-pull repo ก่อนเมื่อเปิด git_sync และต้องมี prefix ที่ลงทะเบียนแล้ว
# เมื่อ office.team.yaml มีรายการ — ดู Multi-user ด้านล่าง)
./ai-dev-office/run-agent.sh intake "Fix wallet callback failure"
./ai-dev-office/run-agent.sh verify "$TASK_ID"
./ai-dev-office/run-agent.sh cleanup
```

Skill guides: [docs/skills/office-intake.md](docs/skills/office-intake.md) · [office-verify.md](docs/skills/office-verify.md) · [office-cleanup.md](docs/skills/office-cleanup.md)

---

## Multi-user (หลายเครื่อง sync ผ่าน git)

ทีมที่ต่างคนต่างเครื่องต้องตั้ง task prefix ของตัวเองก่อนใช้ intake
เพื่อไม่ให้เลข TASK ชนกันข้ามเครื่อง — ง่ายสุด: กรอกชื่อในช่อง
"Your name" บน dashboard แล้วระบบจัดให้ทั้ง config และ registry หรือตั้งเอง:

```yaml
# office.config.local.yaml (gitignored — ของใครของมัน)
office:
  task_prefix: EA   # -> intake จอง TASK-EA-001, TASK-EA-002, ...
```

แล้ว claim ใน `office.team.yaml` (committed): เพิ่ม `EA: <ชื่อ>` ใต้
`prefixes:` + commit+push — เมื่อ registry มีรายการแล้ว intake จะบังคับให้
ทุกคนใช้ prefix ที่ลงทะเบียน

เครื่องที่เป็นเจ้าของหลาย prefix (เช่น prefix เป็นรหัสโปรเจกต์) ใส่
`extra_task_prefixes: [KAS, VS]` ใต้ `office:` ในไฟล์เดียวกัน แล้วใช้
`./run-agent.sh intake --prefix VS "..."` — ดู
[docs/multi-user-git.md](docs/multi-user-git.md)

ให้ `intake` pull repo ก่อนเสนอเลขงานใหม่:

```yaml
git_sync:
  enabled: true
```

ส่วน push ต้องสั่งเอง: `bash ai-dev-office/scripts/office-git-sync.sh push "$TASK_ID"`

กติกาเต็ม (registry, ownership ต่อ task, auto-sync, conflict recovery):
[docs/multi-user-git.md](docs/multi-user-git.md)

---

## Dashboard

```bash
cd ai-dev-office/dashboard
npm run install:all
npm run dev
```

`npm run dev` จะ start dashboard server ก่อน แล้วรอ `http://localhost:4310/api/health` พร้อมก่อนค่อย start Vite client เพื่อลด proxy race ตอนเปิด `/api/events`

Default URLs:

- Server API: `http://localhost:4310`
- Client UI: `http://localhost:3000`

ถ้าต้อง expose Vite client ใน network เดียวกัน ให้ส่ง Vite args ผ่าน root dev script ได้:

```bash
npm run dev -- --host
```

Args หลัง `--` จะถูกส่งไปที่ client dev process เท่านั้น ส่วน server ยังใช้ config จาก `dashboard/server/.env` หรือ env vars เช่น `DASHBOARD_PORT`, `AI_OFFICE_ROOT`

รายละเอียดเพิ่ม: [dashboard/README.md](dashboard/README.md)

---

## Validation & Runtime

```bash
# หลังบันทึก status.yaml หรือ *-output.yaml ทุกครั้ง
ruby ai-dev-office/validate-yaml.rb "$TASK_ID"
```

**Loop guard:** `status.yaml` ติดตาม `iteration` — เมื่อถึง `loop_guard.max_iterations` (default `8`) ให้ส่งต่อ `free-roam` (ไม่มีสคริปต์หยุดให้แล้ว)

**ไฟล์สำคัญใน** `runs/<TASK-ID>/`:

| ไฟล์ | หน้าที่ |
|------|---------|
| `task.md` | คำอธิบายงาน (markdown) |
| `status.yaml` | phase/state, routing, dependency gate |
| `pm-output.yaml` | แผน PM, assignment, metadata |
| `<agent>-output.yaml` | handoff ของแต่ละ agent |
| `meta.yaml` | event log (audit) |
| `verification-evidence.md` | หลักฐาน build/test แบบ manual (optional) |

Metadata งาน (id, title, short_name, parent, epic, workstream) อยู่ใน `pm-output.yaml` — ไม่ใช่ YAML ใน `task.md`

---

## Agents (สรุป)

| Agent | หน้าที่ |
|-------|---------|
| `pm` | สร้าง task, วางแผน, assign |
| `dev` | implement งานโฟกัส |
| `dev-2` | งานข้าม service / ซับซ้อน |
| `reviewer` | review + build/test |
| `debugger` | root-cause analysis |
| `devops` | infra, CI/CD, Docker |
| `free-roam` | unblock / escalate |

Legacy: `agents/planner.md`, `agents/tester.md` — อ้างอิง v1 เท่านั้น; v2 ใช้ `pm` และ `reviewer`

---

## SocratiCode (สั้น ๆ)

- Source of truth = โค้ดใน repo · SocratiCode = navigation index เท่านั้น
- **Grok Build:** ตรวจชื่อ MCP ผ่าน `grok inspect --json` แล้วใช้ `socraticode` หรือ `user-socraticode` ก่อน CLI (ดู `.cursor/rules/socraticode.mdc`)
- **Codex:** MCP ก่อน แล้ว fallback `scripts/socraticode-tcp-wrapper.sh`
- `projectPath`: ลอง `"d:\\llm"` (remote) ก่อน ถ้า fail ใช้ `"/Users/earth/Documents/GitHub"` (local Docker SocratiCode บนเครื่องนี้ — Qdrant + Ollama ผ่าน `npx -y socraticode`)

รายละเอียด: [README.md § SocratiCode](README.md) · [AGENTS.md § Codebase Discovery](../AGENTS.md)

---

## Scaffold (optional)

```bash
./ai-dev-office/run-agent.sh "$TASK_ID" scaffold dev
./ai-dev-office/run-agent.sh "$TASK_ID" scaffold reviewer --force
```

สร้าง starter `*-output.yaml` สำหรับกรอก manual
