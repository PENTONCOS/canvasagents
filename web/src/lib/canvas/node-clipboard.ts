// 节点剪贴板：复制一段画布内容，粘到本画布或另一个画布。
//
// 两个必须守住的语义：
// 1. 只复制「两端都在选区里」的连线。否则粘出来会有指向原画布节点 id 的悬空线，
//    看上去像连线、点开发现端点不存在（之前就是这个 bug）。
// 2. 分组关系跟着走：被复制的节点如果属于某个被复制的分组，groupId 要重映射；
//    分组本身没被复制时，groupId 丢掉（不然会挂到原分组上去，视觉上"粘完就不见了"）。
//
// 全部是纯函数：不碰 store、不碰 localStorage、不读时间，方便单测。

import type { CanvasConnection, CanvasNodeData, Position } from "@/types/canvas";

export const CANVAS_CLIPBOARD_VERSION = 1;
export const CANVAS_CLIPBOARD_STORAGE_KEY = "canvasagents:node-clipboard";

export type CanvasClipboardPayload = {
    version: number;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    copiedAt: number;
};

function cloneNode(node: CanvasNodeData): CanvasNodeData {
    return { ...node, position: { ...node.position }, metadata: node.metadata ? { ...node.metadata } : undefined };
}

/**
 * 复制选区。
 * 连线只保留 from 与 to 都在选区内的那些——跨画布的悬空边没有任何意义。
 */
export function captureClipboard(nodes: CanvasNodeData[], connections: CanvasConnection[], selectedIds: Iterable<string>): CanvasClipboardPayload {
    const ids = new Set(selectedIds);
    const copiedNodes = nodes.filter((node) => ids.has(node.id)).map(cloneNode);
    const copiedConnections = connections
        .filter((connection) => ids.has(connection.fromNodeId) && ids.has(connection.toNodeId))
        .map((connection) => ({ ...connection }));
    return { version: CANVAS_CLIPBOARD_VERSION, nodes: copiedNodes, connections: copiedConnections, copiedAt: Date.now() };
}

/** 剪贴板内容的包围盒；空内容返回 null。 */
export function clipboardBounds(payload: CanvasClipboardPayload) {
    if (!payload.nodes.length) return null;
    return payload.nodes.reduce(
        (acc, node) => ({
            left: Math.min(acc.left, node.position.x),
            top: Math.min(acc.top, node.position.y),
            right: Math.max(acc.right, node.position.x + node.width),
            bottom: Math.max(acc.bottom, node.position.y + node.height),
        }),
        { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
}

/**
 * 生成粘出来的节点与连线（id 全部新生成）。
 * 传 center 时把这段内容整体居中到该点（画布坐标系）；不传则按 dx/dy 平移。
 */
export function materializeClipboard(
    payload: CanvasClipboardPayload,
    options: { makeId: (node: CanvasNodeData) => string; makeConnectionId?: (connection: CanvasConnection) => string; center?: Position; dx?: number; dy?: number },
): { nodes: CanvasNodeData[]; connections: CanvasConnection[] } {
    if (!payload.nodes.length) return { nodes: [], connections: [] };

    let dx = options.dx ?? 0;
    let dy = options.dy ?? 0;
    if (options.center) {
        const bounds = clipboardBounds(payload);
        if (bounds) {
            dx = options.center.x - (bounds.left + bounds.right) / 2;
            dy = options.center.y - (bounds.top + bounds.bottom) / 2;
        }
    }

    const idMap = new Map<string, string>();
    const nodes = payload.nodes.map((node) => {
        const id = options.makeId(node);
        idMap.set(node.id, id);
        return {
            ...cloneNode(node),
            id,
            position: { x: Math.round(node.position.x + dx), y: Math.round(node.position.y + dy) },
        };
    });

    const pastedNodes = nodes.map((node) => {
        const groupId = node.metadata?.groupId;
        if (!groupId) return node;
        const mapped = idMap.get(groupId);
        if (mapped) return { ...node, metadata: { ...node.metadata, groupId: mapped } };
        // 分组没被一起复制：把 groupId 摘掉，避免挂到原画布的分组上。
        const { groupId: _dropped, ...rest } = node.metadata ?? {};
        return { ...node, metadata: rest };
    });

    const connections = payload.connections.flatMap((connection) => {
        const fromNodeId = idMap.get(connection.fromNodeId);
        const toNodeId = idMap.get(connection.toNodeId);
        // 两端都得在粘出来的这批节点里，否则这条线是悬空的，直接不粘。
        if (!fromNodeId || !toNodeId) return [];
        return [
            {
                ...connection,
                id: options.makeConnectionId ? options.makeConnectionId(connection) : `${connection.id}-copy`,
                fromNodeId,
                toNodeId,
            },
        ];
    });

    return { nodes: pastedNodes, connections };
}

/** 读 localStorage 里的剪贴板；脏数据一律当空，不抛错。 */
export function parseClipboardPayload(raw: string | null): CanvasClipboardPayload | null {
    if (!raw) return null;
    try {
        const value = JSON.parse(raw) as Partial<CanvasClipboardPayload>;
        if (!value || typeof value !== "object") return null;
        if (!Array.isArray(value.nodes) || !Array.isArray(value.connections)) return null;
        const nodes = value.nodes.filter((node): node is CanvasNodeData => Boolean(node) && typeof node === "object" && typeof node.id === "string" && typeof node.type === "string");
        const connections = value.connections.filter(
            (connection): connection is CanvasConnection =>
                Boolean(connection) && typeof connection === "object" && typeof connection.fromNodeId === "string" && typeof connection.toNodeId === "string",
        );
        if (!nodes.length) return null;
        return {
            version: typeof value.version === "number" ? value.version : CANVAS_CLIPBOARD_VERSION,
            nodes,
            connections,
            copiedAt: typeof value.copiedAt === "number" ? value.copiedAt : 0,
        };
    } catch {
        return null;
    }
}
