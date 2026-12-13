# 061G · Accounts and system pages

Start after **061F**. Read the [shared spec and overrides](README.md) and phase 6 of the [UI handoff](../060-ui-photo-finish.md). Branch `feat/061g-account`. The shared FR, NFR and evidence rules apply.

## Goal, ownership and interfaces

Own auth, My bids, My listings shell, reply list, account notifications and 404. Reuse seller and auction components without changing their APIs. Preserve password and Google states, return intent, seller-only copy and delete confirmation.

## Acceptance

- U6.1 Verify provider cancellation and both successful returns without unsolicited writes.
- U6.2 Compare every status, standing, price, mileage, action and unread count to the response, including an incomplete intake.
- U6.3 Confirm deletion, reply, remove, translate, expand notification and 404 recovery in both locales. Keep personal bell events separate from public banners.
- U6.4 Close [G-14](../../audit/061a-baseline.md) in the shared test mock. Provide the existing signed notification list and read contracts before the generic profile fallback. Verify empty, populated, pagination, unread count, read-one and read-all using the shared mock without a browser interception. Exercise typed service failure, localized retry and recovery. Keep the real service contract unchanged.
- U6.5 Recheck [F13 and ER1](../../audit/demo-l-controls.md) independently of the mock correction. A controlled render exception must leave a localized heading, retry and safe exit in both languages without raw exception text. Confirm normal navigation after recovery.
- U6.6 Repeat [H15](../../audit/demo-l-controls.md) for a failed recent-list request followed by a populated response. Retry must restore the correct list once without marking anything read. Exercise the full page and the count independently. The empty-list stub is only a baseline.

Keep all work within this phase. Existing APIs, data rights and product behavior are fixed. The Builder chooses file structure and local test fixtures. Any new dependency or conflicting shared change goes back to the Architect.
