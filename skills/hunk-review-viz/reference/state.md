# State and files

Where a review keeps its data. Read this when a mark, page or folder looks wrong, or to give an older review a newer page.

- `~/.agents/state/hunk-review-viz/reviews.json`: review name → page folder and URL.
- The page folder (a viz page, `hunk-review-<name>`): `review.json` (repos and ranges; written by `open`), `order.json` (yours), `.viz-data/state.json` (marks and replies; written by the page and `reply`), `.viz-data/feedback.jsonl` (Send and spoken comments).
- A page keeps the template files it was made with. To give an older review a newer page, copy `template/*.ts` and `review.css` over its folder.
