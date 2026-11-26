// 一键整理画布：按连线关系把节点排成左→右的列，孤立节点归到最后一列。
//
// 设计取舍：
// - 只做纯计算，不碰 store / DOM，方便单测覆盖（环形连线、孤立节点、已有顺序）。
// - 分组节点（Group）不参与：它是个「框」，跟着别人挪会把框里的东西甩出去，留给用户手动摆。
// - 图层用最长路径（Kahn 拓扑 + 逐层递推），环形连线不报错：入度为 0 的先排，
//   剩下的按原有顺序补到最后一列，保证「整理」永远不会把画布搞丢节点。
// - 同层内保持用户现有上下顺序（按 y 再按 x），整理后视觉跳变最小。

import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";

/** 列间距 / 行间距：留出连线与节点工具条的空间。 */
export const AUTO_LAYOUT_COLUMN_GAP = 140;
export const AUTO_LAYOUT_ROW_GAP = 56;

type Box = { id: string; width: number; height: number; order: number };

function layoutableNodes(nodes: CanvasNodeData[]): CanvasNodeData[] {
    return nodes.filter((node) => node.type !== CanvasNodeType.Group);
}

/**
 * 分列：接线的走向决定列号。
 * 没有入边的节点在第 0 列；其余节点 = 所有上游列号的最大值 + 1。
 * 处理不了的（互相成环、或上游本身成环）统一落到「已排序的最后一列之后」。
 */
export function assignLayoutColumns(nodes: CanvasNodeData[], connections: CanvasConnection[]): Map<string, number> {
    const candidates = layoutableNodes(nodes);
    const ids = new Set(candidates.map((node) => node.id));
    const edges = connections.filter((conn) => ids.has(conn.fromNodeId) && ids.has(conn.toNodeId) && conn.fromNodeId !== conn.toNodeId);

    const incoming = new Map<string, string[]>();
    const outgoing = new Map<string, string[]>();
    for (const id of ids) {
        incoming.set(id, []);
        outgoing.set(id, []);
    }
    for (const edge of edges) {
        // 同一对节点之间可能有多条线（不同语义的边），去重后再算入度，否则拓扑永远消不掉。
        const from = incoming.get(edge.toNodeId);
        if (!from || from.includes(edge.fromNodeId)) continue;
        from.push(edge.fromNodeId);
        outgoing.get(edge.fromNodeId)?.push(edge.toNodeId);
    }

    const column = new Map<string, number>();
    const remaining = new Set(ids);
    for (const id of ids) {
        if ((incoming.get(id) ?? []).length === 0) column.set(id, 0);
    }
    let guard = 0;
    while (remaining.size > 0 && guard <= ids.size + 1) {
        guard += 1;
        let progressed = false;
        for (const id of [...remaining]) {
            const ups = incoming.get(id) ?? [];
            if (!ups.every((up) => column.has(up))) continue;
            const next = ups.reduce((max, up) => Math.max(max, (column.get(up) ?? 0) + 1), 0);
            column.set(id, next);
            remaining.delete(id);
            progressed = true;
        }
        if (!progressed) break;
    }
    // 成环的一坨：保留它们原本的版面顺序，排在已知列的右边。
    if (remaining.size > 0) {
        const maxKnown = Math.max(0, ...[...column.values()]);
        [...remaining].forEach((id) => column.set(id, maxKnown + 1));
    }
    return column;
}

/** 同层排序键：先按当前 y，再按 x，最后按 id（保证确定性）。 */
function visualOrder(nodes: CanvasNodeData[]): Map<string, number> {
    const sorted = [...nodes].sort(
        (a, b) => a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return new Map(sorted.map((node, index) => [node.id, index]));
}

/**
 * 计算整理后的坐标。
 * 返回只包含可移动节点的新坐标，调用方按 id 应用即可（Group 不在结果里，保持原位）。
 * 整体以现有内容的左上角为锚点，整理后视野不会整个跑掉。
 */
export function autoLayoutNodes(nodes: CanvasNodeData[], connections: CanvasConnection[]): Map<string, Position> {
    const candidates = layoutableNodes(nodes);
    if (candidates.length === 0) return new Map();

    const column = assignLayoutColumns(candidates, connections);
    const order = visualOrder(candidates);
    const byId = new Map(candidates.map((node) => [node.id, node]));

    const columns = new Map<number, Box[]>();
    for (const node of candidates) {
        const index = column.get(node.id) ?? 0;
        const list = columns.get(index) ?? [];
        list.push({ id: node.id, width: node.width || 1, height: node.height || 1, order: order.get(node.id) ?? 0 });
        columns.set(index, list);
    }

    const anchorX = Math.min(...candidates.map((node) => node.position.x));
    const anchorY = Math.min(...candidates.map((node) => node.position.y));

    const positions = new Map<string, Position>();
    let x = anchorX;
    for (const index of [...columns.keys()].sort((a, b) => a - b)) {
        const boxes = (columns.get(index) ?? []).sort((a, b) => a.order - b.order);
        let y = anchorY;
        let widest = 0;
        for (const box of boxes) {
            const source = byId.get(box.id);
            positions.set(box.id, { x: Math.round(x), y: Math.round(y) });
            // 以节点真实左上角为基准不用它的原始 y，这样排列后的列是整齐的。
            if (!source) continue;
            y += box.height + AUTO_LAYOUT_ROW_GAP;
            widest = Math.max(widest, box.width);
        }
        x += widest + AUTO_LAYOUT_COLUMN_GAP;
    }
    return positions;
}
