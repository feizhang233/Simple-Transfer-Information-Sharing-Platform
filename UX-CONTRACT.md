# UX Contract

## Product context

- Audience: 小型团队财务录入、付款执行、复核与管理员。
- Primary jobs: 付款协作、回单与归档、银行账户维护、按日期记录自有账户余额。
- Target market(s): 仓库只确认简体中文与人民币显示，不声明额外法域。
- Active locales: `zh-CN`。
- Timezone/calendar policy: 日期字段是本地业务 date-only，界面使用公历；时间戳按服务端当前时区记录并以分钟显示。
- Accessibility target: WCAG 2.2 AA。

## Business-context sources

| Domain / scope | Authoritative source | Source type | Reviewed date |
|---|---|---|---|
| Permission model | `README.md`“默认角色”与 `backend/app/security.py` | Product brief + server policy | 2026-09-02 |
| Account and balance lifecycle | `backend/app/models.py`, `backend/app/schemas.py`, `backend/app/main.py` | API/domain contract | 2026-08-29 |
| Database backup scope | `README.md`“数据与隐私”与 `backend/app/database_io.py` | Product brief + import/export contract | 2026-08-29 |
| Payment workflow | `README.md`“推荐流程”与 `backend/app/workflow.py` | Product brief + state machine | 2026-08-29 |
| Sensitive data boundary | `README.md`“数据与隐私” | Product brief | 2026-08-29 |

## Visual contract

- Project `DESIGN.md`: `DESIGN.md`。
- Token ownership model: existing runtime canonical。
- Runtime design-system/token source: `app/globals.css :root`。
- Mapping/export/adapters: CSS variables consumed directly by page and shared class recipes。
- Token drift gate: strict premium audit plus source comparison when global tokens change。
- Supported themes: light; forced-colors returns scrollbar and system contrast ownership to the platform。

## Canonical UI Map

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Select/Listbox | `app/components/choice-select.tsx`; native select for simple stable lists | `DESIGN.md` + this contract | authored / native | keyboard + opened popup |
| Date | native `input[type=date]` | this contract | native date-only | locale + keyboard + browser |
| Form | page form handlers + FastAPI/Pydantic validation | API schema + this contract | create / edit / batch revision | unit + rendered source + browser |
| Scrollbar | `app/globals.css` global baseline | `DESIGN.md` | stable-gutter geometry exception | strict audit + computed style |
| Toast | Home shared toast viewport | this contract | success / error acknowledgment | live-region/source + browser |
| CRUD | FastAPI endpoints + owning page | API/domain contract | stay on selected date or owning list | backend test + browser flow |

## Component behavior

| Component | Default | Hover | Focus | Active | Disabled | Busy | Error |
|---|---|---|---|---|---|---|---|
| Button | visible label and icon | tonal/elevation change | 3px primary ring | pressed state | reduced opacity, no action | fixed geometry, duplicate blocked | persistent local recovery |
| Input | labeled, stable height | border cue | primary ring | n/a | non-interactive | preserves value | text + `aria-invalid` + description |
| Textarea | resize none, adequate rows | border cue | primary ring | n/a | non-interactive | preserves value | associated message |
| Table/list | bounded owner and clear columns | row surface | semantic controls focus | current row/date | reason retained | stable loading region | scoped retry state |

## Dataset navigation

- Balance date history: server-bounded to the latest 12 dates; selected date is explicit and each date loads a bounded account set.
- Payment lists: `/api/payments/page` server pagination, 25 rows per page, SQL-filtered totals. Search and category/type/account/status/date filters use the same query as Excel export. Filter changes reset to page 1; deleted/out-of-range pages are clamped by the server.
- Payment search is debounced by 300ms, paused during Chinese IME composition, and aborted on query changes. Search and pagination stay in the mounted single-page workspace rather than the URL because filters can contain bank account / counterparty information.
- Workspace summaries omit receipts and retain only the latest 20 audit events across all orders; the complete detail is fetched when opened. The summary index is still proportional to the number of orders, while list requests and DOM rows are bounded.
- Own-bank-account settings continue to manage owned accounts only. Historical order reuse begins on a record row or its detail through “再次使用”.
- Empty/no-results/error/loading treatment: same card footprint; empty explains the next action, error remains visible with reload.
- Back/scroll restoration: the single-page shell retains current page state; balance date is kept while the page remains mounted.

## Flow ledger

| Operation | Trigger | Pending | Success destination | Success feedback | Failure recovery | Focus outcome | Source ref |
|---|---|---|---|---|---|---|---|
| Create balance snapshot | 保存本日余额 | disabled fixed-width button | selected date账页 | shared toast | persistent page alert + retained values | current账页 | API/domain contract |
| Edit balance snapshot | 保存本日余额 | same as create | selected date账页 | shared toast | 409 conflict asks reload; values retained | current账页 | API/domain contract |
| Change date | date input/history item | stable page loader | requested date账页 | none | persistent alert + retry | requested date control/list | API/domain contract |
| Cancel/back with edits | sidebar/date selection | none | remain or chosen destination | none | app-owned keep/discard dialog | keep-editing button or destination | this contract |
| Database import | 导入数据库 | confirmation action busy | account list | shared toast with counts | dialog remains/retry; source file cleared | import context | database import contract |

## Navigation and responsive behavior

- Route document title policy: `{page title} · 款序` after authentication; login keeps layout metadata title.
- Breadcrumb policy: sidebar group and breadcrumb group must match.
- Sidebar transformation: 232px desktop, 76px compact desktop, modal-like drawer on narrow screens.
- Balance responsive strategy: desktop uses ledger + date index; tablet stacks index below ledger; phone converts each account row to a labeled single-column block without hiding values/actions.
- Truncation/full-value access: account identity retains name and masked number; complete account numbers remain on the established account/detail surfaces.

## Overlays and feedback

- Dialog primitive: application-owned `action-dialog` / `ConfirmDialog`; browser dialogs are prohibited.
- Destructive confirmation: explicit object, consequence, real verb; busy mutation stays in dialog.
- Toast placement/duration/deduplication: one bottom-centered viewport, 2.6 seconds, acknowledgment only.
- Unsaved changes: balance date/sidebar changes show “继续编辑 / 放弃修改”; actual unload uses narrow `beforeunload` only.
- Layer contract: toast > dialog > drawer > popover > navigation.

## Async and resilience

- Financial mutations are pessimistic and only announce success after server acknowledgment.
- Duplicate submit is blocked by busy state.
- Balance reads are abortable on date change; stale responses cannot overwrite a newer selection.
- Existing records carry `expected_updated_at`; server returns 409 rather than silently overwriting another member's revision.
- Multi-tab mutations broadcast workspace refresh; a conflict still requires authoritative reload.
- Failed saves preserve entered values and offer explicit reload where safe.

## Validation

- Client validates presence, numeric format, two decimal places and 16 integer digits; Pydantic/Decimal is server authority.
- Forms use `noValidate`; first invalid balance receives focus and exposes associated error text.
- Future snapshot dates are rejected by both native max and server validation.
- Account balances are not stored in localStorage.

## Permission and clipboard

- All ready users may view, create, and revise account balances, matching payment collaboration in `README.md` and `ReadyUser` in `security.py`. Account create/edit/disable and database import/export remain reviewer/admin only.
- Users who have not changed the initial password see the same complete data with a clear permission note and no save action.
- Backend authorization is mandatory; UI visibility is not the security boundary.

## Verification

- Required static commands: `npm run lint`, `npm test`, backend unittest discovery, strict premium UI audit, `git diff --check`.
- Browser matrix: desktop and narrow viewport; create/edit, loading, empty, error/conflict copy, keyboard focus, unsaved guard and reduced motion.
- Canonical sibling flow: bank account settings for permission/navigation; payment form for save feedback and data-entry density.
- CRUD/failure evidence: `backend/tests/test_account_balances.py`, `backend/tests/test_database_io.py`, `tests/rendered-html.test.mjs`.

## Order refactor — 2026-09-07

- Business source: current user request confirms four categories: 承包费 / 工资 / 一般开支 / 对内转账. Existing uncategorized orders retain 未分类; migration must not infer a financial category.
- New display numbers use `P000001` onward, allocated by a transactional database sequence. Existing numbers are immutable and searchable; imported numbers are checked for collision. The sequence is not reset by deleting orders or restoring financial records.
- Reuse copies payer/payee identity, purpose, note and category into an unsaved new draft. The date becomes today, amount must be re-entered, and inactive/missing accounts must be reselected. No original ID, status, approver, receipt or audit history is copied; no write occurs until “保存记录”.
- Classification can be changed in the row or detail. The existing server edit policy applies, including completed-order restrictions from `security.py`; `expected_updated_at` prevents overwriting a newer classification. Classification is included in JSON backup and Excel export; backups without the field remain importable.
- Login is owned by `app/page.tsx` and `components/login-screen.tsx`; authenticated UI is lazy-loaded from `app/workspace.tsx`. Restore validates only `/auth/me`; network failure preserves a potentially valid saved session. Initial-password change blocks workspace data loading until resolved.
- Saves are pessimistic and protected from double submit. Form errors remain inline; cancel, record switching and sidebar navigation use the same unsaved “保存并继续 / 放弃修改 / 取消” flow. Busy saves cannot close or navigate away.
- `use-modal-focus.ts` owns focus containment, nested-dialog restoration, background inertness and body scroll lock. `ChoiceSelect` supports Arrow keys, Home/End, Escape, selection focus return and internal scrolling without dismissal.
- Runtime verification: `tests/ui-interactions.test.tsx` uses React + Happy DOM for state/event assertions; it is not a real-browser rendering, layout or frame-rate test. Rendered server HTML, full build, typecheck, lint and backend tests provide separate evidence.
