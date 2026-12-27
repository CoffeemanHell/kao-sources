// itch.io browse pages for tests, in its markup.
/** One browse-page cell, in itch.io's markup. */
export const cell = ({ id = 1, title, author, url, ratings, web = false, windows = true, text = "A game." }) =>
  `<div class="game_cell has_cover lazy_images" dir="auto" data-game_id="${id}"><div class="game_thumb"><a href="${url}" class="thumb_link game_link">` +
  `<img data-lazy_src="https://img.itch.zone/aW1n${id}/315x250%23c/x.png"/></a></div><div class="game_cell_data"><div class="game_title">` +
  `<a data-action="game_grid" class="title game_link" data-label="game:${id}:title" href="${url}">${title}</a>` +
  `</div><div title="${text}" class="game_text">${text}</div><div class="game_author"><a data-action="game_grid" href="https://x.itch.io">${author}</a></div>` +
  `<div><div data-tooltip="4.50 average rating from ${ratings} total ratings" class="game_rating"><span class="rating_count">(${ratings.toLocaleString("en-US")}<span class="screenreader_only"> total ratings</span>)</span></div></div>` +
  `<div class="game_genre">Platformer</div><div class="game_platform">${web ? '<span class="web_flag">Play in browser</span>' : ""}` +
  `${windows ? '<span class="icon icon-windows8" aria-hidden="true" title="Download for Windows"></span>' : ""}</div></div></div>`;

export const itchFetch = (pages) => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const u = new URL(url);
    const list = u.pathname.split("/").pop();
    const content = pages[list]?.[Number(u.searchParams.get("page")) - 1] ?? "";
    return new Response(JSON.stringify({ content, num_items: content ? 1 : 0, page: 1 }));
  };
  return { fetch, calls };
};

