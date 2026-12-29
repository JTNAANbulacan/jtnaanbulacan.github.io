# Unified Worship Team Hub patching and release-history rules

## Current patch
- Current displayed patch: **3.2**
- Baseline: Patch 1.1.
- Patch 3.1 records the 20 major feature groups consolidated in the portal's Super Admin-only Patch History.

## Versioning rule
1. A newly completed **major feature group** added to the unified Worship Team Hub increments the displayed patch number by **0.1**.
2. Bug fixes, minor adjustments, styling-only changes, and routine maintenance do not automatically increment the patch number.
3. Do not increment the version merely because a change has multiple commits. Count the delivered major feature group once.
4. Update the patch label in `worship-team-hub/portal/index.html`.
5. Add a dated entry to the Super Admin-only Patch History in that same portal, including the new patch number and a clear list/summary of the major features included.
6. Preserve earlier patch entries; never replace the historical record with only the latest entry.
7. Keep the patch label and Patch History current together in the same change. Do not claim a patch has been released until the relevant code has been committed and the deployment status is verified.

## Access control
- Patch History navigation and content are visible only to Super Admin accounts.
- Keep the Super Admin check in both the navigation visibility logic and the `showView` access guard. Hiding a menu item alone is not sufficient.
- Preserve the existing account permissions, layouts, and app behavior when editing patch history.

## Patch 3.1 record
Patch 3.1 consolidates the 20 major feature groups listed in the portal's Patch History, counted since Patch 1.1. This is the project's agreed feature-count patch convention, not a claim that 20 separate release deployments occurred.


## Patch 3.2 record
- **Unified UI/UX Experience Upgrade** for the portal shell.
- Added immediate interaction feedback, in-place card expansion, crossfade/masked view transitions, edge-aware scrolling, stronger focus hierarchy, prioritized workspace navigation, larger touch targets, reduced navigation friction, and responsive action feedback.
- Respects reduced-motion and the app's no-motion preference.
- Scope: unified portal shell and transitions into the existing Worship Hub and Presenter workspaces. Embedded workspace internals and their Cloudflare services were not changed in this patch.
