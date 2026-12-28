-- Coloured highlights for the Word export. pandoc writes every highlight as yellow, so a span
-- such as [==text==]{.green} is bracketed with a pair of bookmarks named mmhl_green_<n>;
-- docx-post.js sets the colour of the runs between them and removes the bookmarks.

local COLOURS = { yellow = true, green = true, blue = true, pink = true, red = true }
local count = 0

local function has_mark(el)
  local found = false
  pandoc.walk_inline(el, {
    Span = function(s) if s.classes:includes('mark') then found = true end end
  })
  return found
end

function Span(el)
  local colour
  for _, c in ipairs(el.classes) do
    if COLOURS[c] then colour = c end
  end
  if not colour then return nil end
  local content = el.content
  -- [text]{.pink} with no ==...== inside is a highlight in that colour as well.
  if el.classes:includes('mark') or not has_mark(el) then
    content = { pandoc.Span(content, pandoc.Attr('', { 'mark' })) }
  end
  count = count + 1
  local id = 900000 + count
  local out = pandoc.List({ pandoc.RawInline('openxml',
    string.format('<w:bookmarkStart w:id="%d" w:name="mmhl_%s_%d"/>', id, colour, count)) })
  out:extend(content)
  out:insert(pandoc.RawInline('openxml', string.format('<w:bookmarkEnd w:id="%d"/>', id)))
  return out
end
