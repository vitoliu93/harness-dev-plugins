---
name: use-html
description: >-
  Build one HTML page that makes something quick to grasp — a concept, repo, business flow, document, retro, or report.
  Use when the user asks for it, or on your own whenever a diagram or chart would explain it better than text.
metadata:
  kind: atom
---

# use-html

HTML is here because a picture says more than prose. The page has one rule: restraint.

- Draw whatever can be drawn; reach for graphs and charts first. What the picture shows, do not repeat in words — not even as a conclusion.
- Keep only the text the picture needs: titles, axis labels, node names, legends. Where the picture falls short, add one short note.
- Leave out: any self-introduction, restating the request, "what this page covers", background, process, reminders, caveats, evidence, lists of facts.

Look, libraries and the never-list are in [taste.md](references/taste.md). Read it before you write the page, and follow it exactly.

## Steps

1. Write the key message as one sentence. It is the page title. Then choose the pictures that show it.
2. Write the file.
3. Take screenshots and look at every image:

   ```bash
   USE_HTML_SKILL_DIR="<absolute path of the directory containing this SKILL.md>";
   bun "$USE_HTML_SKILL_DIR/scripts/screenshot.ts" <file>
   ```

   It prints one PNG for each 1600 px of page height, then any page errors. Fix the errors, anything that breaks taste.md, and anything hard to read: overlapping labels, empty charts, cut-off text. Repeat until the page is clean.
4. Open the file with `open <file>`.
