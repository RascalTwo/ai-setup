# Sources: news and blogs

Part of the `upgrade-ai-setup` skill: the sources one subagent consumes in step 2. The window, the dated-view rule and the fallbacks are in SKILL.md.

- Anthropic news: no feed. The sitemap https://www.anthropic.com/sitemap.xml gives each `/news/` URL a `lastmod`, but bulk reindexes restamp old pages, so `lastmod` only shortlists: date each candidate from its own page and read those in the window.
- Claude blog (claude.com, where product launches such as Sheets, Whiteboards, Managed Agents and Meetings land, often not on anthropic.com/news): no feed, and its sitemap has no `lastmod`. The listing https://claude.com/blog (the same page as `/resources/articles`) carries a `Mon D, YYYY` date beside each `/resources/articles/<slug>` link in its server-rendered HTML: save it, extract slug and date pairs, and read every article in the window. Also check https://claude.com/resources/product-updates the same way.
- Claude changelog: https://claude.com/changelog/rss.xml (RSS with `pubDate`, 50 items; small product changes across Claude, Claude Code, the API and admin, such as safeguards or a new setting, that get no blog post). Open each entry's link for the full note.
- Claude developer blog: https://claude.dev/rss.xml (Claude Code and API posts, such as changes to built-in subagents or model aliases, that the claude.com blog only links to).
- OpenAI news: https://openai.com/news/rss.xml (the article pages refuse curl with 403: read them in the browser).
- Simon Willison: https://simonwillison.net/atom/everything/
- Drew Breunig: https://www.dbreunig.com/feed.xml
- AI Hero: https://www.aihero.dev/rss.xml
- AI News (Latent Space, formerly news.smol.ai): https://latent.space/feeds/news.xml
- Hacker News: `https://hn.algolia.com/api/v1/search?tags=story&numericFilters=points>200,created_at_i>=<start epoch>&hitsPerPage=200` (check the epoch with `date -r <epoch>`: it must print the window start), keep the AI stories, and read each linked article and the top of its thread.
