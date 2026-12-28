-- Tidies pandoc's docx+styles output for editing in Markie Mark.
-- Unwraps custom-style divs/spans for styles that carry no meaning in Markdown,
-- drops Word bookmark ids, and (when MM_UNLIST=1) turns top-level decimal lists
-- back into plain paragraphs, since Markie Mark numbers paragraphs on export.

local NOISE = {
  ['normal'] = true, ['body text'] = true, ['first paragraph'] = true, ['compact'] = true,
  ['footnote text'] = true, ['footnote reference'] = true, ['endnote text'] = true,
  ['endnote reference'] = true, ['hyperlink'] = true, ['list paragraph'] = true,
  ['default paragraph font'] = true, ['no spacing'] = true,
}

local function is_noise(attr)
  local style = attr.attributes['custom-style']
  return style and NOISE[style:lower()]
end

local QUOTE = { ['quote'] = true, ['block text'] = true, ['intense quote'] = true }

function Div(el)
  if is_noise(el.attr) then return el.content end
  local style = el.attributes['custom-style']
  if style and QUOTE[style:lower()] then
    if #el.content == 1 and el.content[1].t == 'BlockQuote' then return el.content[1] end
    return pandoc.BlockQuote(el.content)
  end
end

function Note(el)
  local first = el.content[1]
  if first and (first.t == 'Para' or first.t == 'Plain') then
    while first.content[1] and (first.content[1].t == 'Space' or first.content[1].t == 'SoftBreak') do
      first.content:remove(1)
    end
  end
  return el
end

local COLOURS = { yellow = true, green = true, blue = true, pink = true, red = true }

function Span(el)
  -- Tracked changes are read so that comments come through; take them as accepted.
  if el.classes:includes('insertion') then return el.content end
  if el.classes:includes('deletion') or el.classes:includes('paragraph-insertion')
    or el.classes:includes('paragraph-deletion') then return {} end
  if el.classes:includes('comment-start') or el.classes:includes('comment-end') then return nil end
  -- Highlight colours, tagged as character styles by importer.js.
  local colour = (el.attributes['custom-style'] or ''):match('^MarkieHL (%a+)$')
  if colour and COLOURS[colour] then
    local mark = pandoc.Span(el.content, pandoc.Attr('', { 'mark' }))
    if colour == 'yellow' then return mark end
    return pandoc.Span({ mark }, pandoc.Attr('', { colour }))
  end
  if is_noise(el.attr) then return el.content end
  if #el.content == 0 then return {} end
  if el.identifier ~= '' and #el.classes == 0 and next(el.attributes) == nil then return el.content end
end

-- Word's image sizes would force the image out as raw HTML.
function Image(el)
  el.attr = pandoc.Attr()
  return el
end

-- A captioned figure becomes ![caption](src), which pandoc reads back as a figure.
function Figure(el)
  local img
  el.content:walk({ Image = function(i) img = img or i end })
  if not img then return nil end
  local caption = pandoc.utils.stringify(el.caption.long)
  if caption ~= '' then img.caption = { pandoc.Str(caption) } end
  return pandoc.Para({ img })
end

local function highlight_colour(el)
  if el.t ~= 'Span' or #el.content ~= 1 or el.content[1].t ~= 'Span' then return nil end
  if #el.classes == 1 and COLOURS[el.classes[1]] and el.content[1].classes:includes('mark') then return el.classes[1] end
end

-- Word splits a highlight into runs; join neighbouring pieces of one colour into one span.
function Inlines(inlines)
  local out = pandoc.List()
  for _, el in ipairs(inlines) do
    local prev = out[#out]
    local colour = highlight_colour(el)
    if colour and prev and highlight_colour(prev) == colour then
      prev.content[1].content:extend(el.content[1].content)
    elseif el.t == 'Span' and prev and prev.t == 'Span' and #el.classes == 1 and el.classes[1] == 'mark'
      and #prev.classes == 1 and prev.classes[1] == 'mark' then
      prev.content:extend(el.content)
    else
      out:insert(el)
    end
  end
  return out
end

-- Word captions arrive as a separate paragraph repeating the image's alt text.
function Blocks(blocks)
  local out = pandoc.List()
  for i, block in ipairs(blocks) do
    local prev = blocks[i - 1]
    local dup = block.t == 'Para' and prev and prev.t == 'Para' and #prev.content == 1
      and prev.content[1].t == 'Image'
      and pandoc.utils.stringify(prev.content[1].caption) == pandoc.utils.stringify(block)
    if not dup then out:insert(block) end
  end
  return out
end

function Header(el)
  el.identifier = ''
  return el
end

function Link(el)
  if el.target:match('^#_') then return el.content end
end

local function unlist(blocks)
  local out = pandoc.List()
  for _, block in ipairs(blocks) do
    if block.t == 'OrderedList' and (block.style == 'Decimal' or block.style == 'DefaultStyle') then
      for _, item in ipairs(block.content) do
        for _, b in ipairs(item) do
          out:insert(b.t == 'Plain' and pandoc.Para(b.content) or b)
        end
      end
    else
      out:insert(block)
    end
  end
  return out
end

function Pandoc(doc)
  if os.getenv('MM_UNLIST') == '1' then doc.blocks = unlist(doc.blocks) end
  return doc
end
