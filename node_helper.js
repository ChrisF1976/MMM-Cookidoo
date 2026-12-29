const NodeHelper = require("node_helper");
const cheerio = require("cheerio");
const fs = require("fs");
const path = require("path");

const BASE_URL = "https://www.rezeptwelt.de";

// Recipe pages contain user-written content, so only this HTML is passed on.
const ALLOWED_TAGS = new Set((
  "a b blockquote br div em figcaption figure h1 h2 h3 h4 h5 h6 hr i img li ol p " +
  "section small span strong sub sup table tbody td th thead tr u ul"
).split(" "));
const ALLOWED_ATTRIBUTES = new Set(["alt", "class", "colspan", "height", "href", "rowspan", "src", "title", "width"]);
// Removed including their content; other unknown tags are only unwrapped.
const REMOVED_TAGS =
  "script, style, noscript, template, iframe, object, embed, svg, math, link, meta, base, " +
  "title, button, input, select, textarea, audio, video";

// Resolve a URL against the recipe site. Returns null unless it is http(s).
function toAbsoluteUrl(url, base) {
  try {
    const absolute = new URL(url, base);
    return ["http:", "https:"].includes(absolute.protocol) ? absolute.href : null;
  } catch {
    return null;
  }
}

function sanitize($, $root, baseUrl) {
  $root.find(REMOVED_TAGS).remove();
  $root.find("*").addBack().contents().filter((i, node) => node.type === "comment").remove();
  $root.find("*").each((i, elem) => {
    const $elem = $(elem);
    if (!ALLOWED_TAGS.has(elem.name)) {
      $elem.replaceWith($elem.contents());
      return;
    }
    for (const [name, value] of Object.entries(elem.attribs)) {
      if (!ALLOWED_ATTRIBUTES.has(name)) {
        $elem.removeAttr(name);
      } else if (name === "href" || name === "src") {
        const url = toAbsoluteUrl(value, baseUrl);
        if (url) {
          $elem.attr(name, url);
        } else {
          $elem.removeAttr(name);
        }
      }
    }
  });
  return $root.html();
}

module.exports = NodeHelper.create({
  start: function () {
    console.log("MMM-Cookidoo node_helper started.");
  },

  socketNotificationReceived: function (notification, payload) {
    // console.log("NodeHelper received socket notification:", notification, payload);

    if (notification === "GET_RECIPES") {
      this.fetchRecipes(payload);
    } else if (notification === "GET_RECIPE_CONTENT") {
      this.fetchRecipeContent(payload);
    } else if (notification === "SAVE_COOKIDOO_LINK") {
      this.saveCookidooLink(payload);
    }
  },

  fetchRecipes: function (url) {
    const self = this;

    fetch(url)
      .then(res => {
        if (!res.ok) {
          throw new Error(`HTTP error! Status: ${res.status}`);
        }
        return res.text();
      })
      .then(html => {
        const $ = cheerio.load(html);
        const recipes = [];

        $("div.bg-body-secondary").each((i, elem) => {
          const $elem = $(elem);

          const title = $elem.find("a.fw-bold.recipe-link").text().trim();
          const link = toAbsoluteUrl($elem.find("a.fw-bold.recipe-link").attr("href"), BASE_URL);

          const image = $elem.find("a.recipe-link img").attr("src");
          const rating = $elem.find("span.rate-amount").text().trim();

          let ratingCount = $elem.find("span.rate-count").text().trim();
          ratingCount = ratingCount.replace(/[()]/g, "");

          const author = $elem
            .find("a.text-primary.link--author.author__name")
            .text()
            .trim();

          if (title && link) {
            recipes.push({
              title,
              link,
              image,
              rating,
              ratingCount,
              author
            });
          }
        });

        if (recipes.length === 0) {
          throw new Error("No recipes found on page.");
        }

        self.sendSocketNotification("RECIPES_RESULT", recipes);
      })
      .catch(err => {
        console.error("Error fetching recipes:", err);
        self.sendSocketNotification("RECIPES_ERROR");
      });
  },

  fetchRecipeContent: function (url) {
    const self = this;

    fetch(url)
      .then(res => {
        if (!res.ok) {
          throw new Error(`HTTP error! Status: ${res.status}`);
        }
        return res.text();
      })
      .then(html => {
        const $ = cheerio.load(html);

        // Remove unwanted elements
        $(
          "div.d-lg-none, " +
          "div.accessories.pt-5, " +
          "div.col.position-relative, " +
          "div.appliances-list.flex-column.d-flex.gap-3, " +
          "div.recipe-cooking-today.bg-primary-subtle.py-5.d-flex.flex-column.align-items-center.gap-4"
        ).remove();

        let $content = $(".recipe-content").first();
        if (!$content.length) {
          $content = $("body");
        }
        const content = sanitize($, $content, url);

        self.sendSocketNotification("RECIPE_CONTENT_RESULT", content);
      })
      .catch(err => {
        console.error("Error fetching recipe content:", err);
        self.sendSocketNotification(
          "RECIPE_CONTENT_RESULT",
          "<p>Error fetching content.</p>"
        );
      });
  },

  // Save the Cookidoo link to a file named "cookidoo.link" in the MMM-Cookidoo folder.
  saveCookidooLink: function (link) {
    const filePath = path.join(__dirname, "cookidoo.link");

    fs.writeFile(filePath, link, err => {
      if (err) {
        console.error("Error saving Cookidoo link:", err);
      }
    });
  }
});
