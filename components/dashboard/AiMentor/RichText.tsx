import type { ReactNode } from 'react';

/**
 * Shows the mentor's markdown — headings, bold, bullet and numbered lists, tables, rules — as real
 * formatting inside a chat bubble. Deliberately small and safe: it builds React elements from the
 * text and never inserts HTML, so nothing the model (or a student's pasted text) says can run as
 * script. Anything it doesn't recognise is shown as plain text, with line breaks kept.
 */

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'hr' }
  | { type: 'p'; lines: string[] };

const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const HEADING = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/;
const UL = /^\s*[-*•]\s+(.*)$/;
const OL = /^\s*\d+[.)]\s+(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function startsNewBlock(line: string, next: string | undefined): boolean {
  return HR.test(line) || HEADING.test(line) || UL.test(line) || OL.test(line) || (line.includes('|') && next !== undefined && TABLE_SEPARATOR.test(next));
}

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    if (UL.test(line)) {
      const items: string[] = [];
      while (i < lines.length && UL.test(lines[i])) {
        items.push((lines[i].match(UL) as RegExpMatchArray)[1]);
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }
    if (OL.test(line)) {
      const items: string[] = [];
      while (i < lines.length && OL.test(lines[i])) {
        items.push((lines[i].match(OL) as RegExpMatchArray)[1]);
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() !== '' && !(paragraph.length > 0 && startsNewBlock(lines[i], lines[i + 1]))) {
      paragraph.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'p', lines: paragraph });
  }
  return blocks;
}

/** **bold** and `code` inside a line; everything else stays text. */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={`${keyPrefix}-${i}`} className="font-bold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={`${keyPrefix}-${i}`} className="rounded bg-[#F6E9E9] px-1 text-[11px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export function RichText({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-2">
      {blocks.map((block, bi) => {
        const key = `b${bi}`;
        switch (block.type) {
          case 'heading':
            return (
              <p key={key} className={block.level <= 2 ? 'pt-1 text-[13px] font-black text-[#8C1C1C]' : 'pt-0.5 text-xs font-bold'}>
                {renderInline(block.text, key)}
              </p>
            );
          case 'ul':
            return (
              <ul key={key} className="list-disc space-y-0.5 pl-4">
                {block.items.map((item, ii) => (
                  <li key={ii}>{renderInline(item, `${key}-${ii}`)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key} className="list-decimal space-y-0.5 pl-4">
                {block.items.map((item, ii) => (
                  <li key={ii}>{renderInline(item, `${key}-${ii}`)}</li>
                ))}
              </ol>
            );
          case 'table':
            return (
              <div key={key} className="-mx-1 overflow-x-auto px-1">
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr>
                      {block.header.map((cell, ci) => (
                        <th key={ci} className="border border-[#F3DCDD] bg-[#FBEFEF] px-2 py-1 text-left font-bold">
                          {renderInline(cell, `${key}-h${ci}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-[#F3DCDD] px-2 py-1 align-top">
                            {renderInline(cell, `${key}-${ri}-${ci}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'hr':
            return <hr key={key} className="border-[#F3DCDD]" />;
          default:
            return (
              <p key={key}>
                {block.lines.map((line, li) => (
                  <span key={li}>
                    {li > 0 && <br />}
                    {renderInline(line, `${key}-${li}`)}
                  </span>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
