// Draws a room's board on a 2D canvas, in the pixels layoutBoard uses.
import type { HomeGroup } from '../../../../../shared/home';
import type { Rgba } from '../../../home/tokens';
import { BOARD, type BoardArea, type BoardLayout, type ChipBox, type Rect } from '../officeBoard';
import { cssColor, type OfficeColors } from './officeColors';

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, r: Rect, radius: number): void {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, radius);
}

/** The text, cut with an ellipsis when it is wider than the room it has. */
function fitText(ctx: Ctx, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  const letters = [...text];
  while (letters.length > 0 && ctx.measureText(`${letters.join('')}…`).width > width) letters.pop();
  return `${letters.join('')}…`;
}

function drawChip(ctx: Ctx, box: ChipBox, colors: OfficeColors): void {
  const { chip } = box;
  const tool: Rgba | null = chip.tool !== null && !chip.unreadable ? colors.tool[chip.tool] : null;
  const tone = tool ?? colors.text3;
  const middle = box.y + box.h / 2;
  roundRect(ctx, box, 12);
  ctx.fillStyle = cssColor(tone, box.standing ? 0.42 : tool ? 0.18 : 0.1);
  ctx.fill();
  ctx.lineWidth = box.standing ? 4 : 2;
  ctx.strokeStyle = cssColor(tone);
  ctx.setLineDash(box.held ? [8, 6] : []);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(box.x + 15, middle, 5, 0, Math.PI * 2);
  ctx.fillStyle = cssColor(tone);
  ctx.fill();
  ctx.font = `500 22px ${colors.fontMono}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = cssColor(tool ? colors.text1 : colors.text2);
  ctx.fillText(fitText(ctx, chip.shortId, box.w - 34), box.x + 27, middle + 1);
}

function drawArea(ctx: Ctx, area: BoardArea, labels: Record<HomeGroup, string>, empty: string, colors: OfficeColors): void {
  const { head, rect } = area;
  const line = head.y + 28;
  const bar = head.w / area.groups.length;
  ctx.textAlign = 'left';
  let x = head.x + 2;
  area.groups.forEach((group, i) => {
    ctx.fillStyle = cssColor(colors.group[group]);
    roundRect(ctx, { x: head.x + i * bar, y: head.y, w: bar, h: 5 }, 2.5);
    ctx.fill();
    ctx.font = `500 26px ${colors.fontSans}`;
    ctx.fillText(labels[group], x, line);
    x += ctx.measureText(labels[group]).width + 28;
  });
  ctx.textAlign = 'right';
  ctx.font = `500 24px ${colors.fontMono}`;
  ctx.fillStyle = cssColor(colors.text1);
  ctx.fillText(String(area.count), head.x + head.w - 4, line);

  roundRect(ctx, rect, 16);
  ctx.fillStyle = cssColor(colors.text1, 0.05);
  ctx.fill();
  if (area.count === 0) {
    ctx.textAlign = 'left';
    ctx.font = `400 24px ${colors.fontSans}`;
    ctx.fillStyle = cssColor(colors.text3);
    ctx.fillText(empty, rect.x + 16, rect.y + 34);
  }
  for (const box of area.chips) drawChip(ctx, box, colors);
  if (area.more !== null) {
    roundRect(ctx, area.more, 12);
    ctx.lineWidth = 2;
    ctx.strokeStyle = cssColor(colors.rimStrong);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = `500 24px ${colors.fontMono}`;
    ctx.fillStyle = cssColor(colors.text1);
    ctx.fillText(`+${area.more.more}`, area.more.x + area.more.w / 2, area.more.y + area.more.h / 2 + 1);
  }
}

export function drawBoard(
  ctx: CanvasRenderingContext2D, board: BoardLayout, head: { title: string; openLine: string; empty: string; labels: Record<HomeGroup, string> }, colors: OfficeColors,
): void {
  ctx.clearRect(0, 0, BOARD.width, BOARD.height);
  roundRect(ctx, { x: 2, y: 2, w: BOARD.width - 4, h: BOARD.height - 4 }, 28);
  ctx.fillStyle = cssColor(colors.solid, 0.92);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = cssColor(colors.rim, 0.55);
  ctx.setLineDash([]);
  ctx.stroke();

  const { header } = board;
  const middle = header.y + header.h / 2;
  ctx.textBaseline = 'middle';
  ctx.font = `500 26px ${colors.fontSans}`;
  const openWidth = ctx.measureText(head.openLine).width;
  ctx.textAlign = 'left';
  ctx.font = `600 38px ${colors.fontSans}`;
  ctx.fillStyle = cssColor(colors.text1);
  ctx.fillText(fitText(ctx, head.title, header.w - openWidth - 32), header.x, middle);
  ctx.textAlign = 'right';
  ctx.font = `500 26px ${colors.fontSans}`;
  ctx.fillStyle = cssColor(colors.text2);
  ctx.fillText(head.openLine, header.x + header.w, middle);

  for (const area of [...board.columns, board.shelf]) drawArea(ctx, area, head.labels, head.empty, colors);
}
