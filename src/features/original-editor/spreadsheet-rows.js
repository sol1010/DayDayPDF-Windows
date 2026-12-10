export function spreadsheetRows(parts, grid) {
  const lines = [];
  for (const part of [...parts].sort((a,b) => a.y+a.h/2-b.y-b.h/2 || a.x-b.x)) {
    const middle = part.y + part.h/2, last = lines.at(-1);
    if (last && Math.abs(last.middle-middle) <= .45*Math.min(part.h,last.height)) last.parts.push(part);
    else lines.push({ middle, height:part.h, parts:[part] });
  }
  const rows = lines.map(line => {
    const cells = [];
    for (const part of line.parts.sort((a,b) => a.x-b.x)) {
      const prev = cells.at(-1), gap = prev ? part.x - prev.right : Infinity;
      const height = Math.min(prev?.h ?? part.h,part.h);
      if (prev && gap >= -height*.2 && gap <= height*.7) {
        const space = gap > height*.18 && !/\s$/.test(prev.text) && !/^\s/.test(part.text);
        prev.text += (space ? ' ' : '') + part.text;
        prev.right = Math.max(prev.right,part.x+part.w);
      } else cells.push({ x:part.x, right:part.x+part.w, h:part.h, text:part.text });
    }
    return cells;
  });
  const columns = [];
  for (const row of [...rows].sort((a,b)=>b.length-a.length)) {
    let edge = -Infinity;
    for (const cell of row) {
      const center = (cell.x+cell.right)/2;
      let best = null, distance = Infinity;
      for (const col of columns) {
        if (col.x <= edge) continue;
        const d = Math.min(Math.abs(cell.x-col.x),Math.abs(center-col.center),Math.abs(cell.right-col.right));
        if (d < distance && d <= Math.max(3,cell.h*.85)) { best=col; distance=d; }
      }
      if (!best) { best={ x:cell.x, center, right:cell.right }; columns.push(best); }
      cell.column=best; edge=best.x;
    }
  }
  columns.sort((a,b)=>a.x-b.x);
  if (grid && parts.length) {
    grid.left=Math.min(...parts.map(part=>part.x));
    grid.top=Math.min(...parts.map(part=>part.y));
  }
  const indexes=new Map(columns.map((col,i)=>[col,i]));
  return rows.map(row=>{
    const values=[];
    for (const cell of row) { const i=indexes.get(cell.column); while(values.length<i) values.push(''); values[i]=cell.text.trimEnd(); }
    return values;
  });
}
