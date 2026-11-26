import { describe, expect, test } from "bun:test";

import { captureClipboard, clipboardBounds, materializeClipboard, parseClipboardPayload } from "./node-clipboard";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

function node(id: string, x = 0, y = 0, extra: Partial<CanvasNodeData> = {}): CanvasNodeData {
    return { id, type: "text", title: id, position: { x, y }, width: 200, height: 100, ...extra };
}

function edge(from: string, to: string, id = `${from}->${to}`): CanvasConnection {
    return { id, fromNodeId: from, toNodeId: to };
}

const makeId = (node: CanvasNodeData) => `copy-${node.id}`;

describe("captureClipboard", () => {
    test("只复制选中的节点", () => {
        const payload = captureClipboard([node("a"), node("b")], [], ["a"]);
        expect(payload.nodes.map((n) => n.id)).toEqual(["a"]);
    });

    test("两端都在选区的连线才复制", () => {
        const payload = captureClipboard([node("a"), node("b"), node("c")], [edge("a", "b"), edge("b", "c")], ["a", "b"]);
        expect(payload.connections.map((c) => c.id)).toEqual(["a->b"]);
    });

    test("复制出来的节点是副本，改副本不影响原对象", () => {
        const source = node("a", 10, 20);
        const payload = captureClipboard([source], [], ["a"]);
        payload.nodes[0].position.x = 999;
        expect(source.position.x).toBe(10);
    });

    test("空选区得到空内容", () => {
        const payload = captureClipboard([node("a")], [], []);
        expect(payload.nodes).toHaveLength(0);
        expect(payload.connections).toHaveLength(0);
    });
});

describe("materializeClipboard", () => {
    test("所有节点换新 id，连线跟着重映射", () => {
        const payload = captureClipboard([node("a"), node("b")], [edge("a", "b")], ["a", "b"]);
        const result = materializeClipboard(payload, { makeId });
        expect(result.nodes.map((n) => n.id)).toEqual(["copy-a", "copy-b"]);
        expect(result.connections[0]).toMatchObject({ fromNodeId: "copy-a", toNodeId: "copy-b" });
    });

    test("指向未复制节点的连线不会粘出来", () => {
        const payload = { version: 1, copiedAt: 0, nodes: [node("a")], connections: [edge("a", "ghost")] };
        const result = materializeClipboard(payload, { makeId });
        expect(result.connections).toHaveLength(0);
    });

    test("居中到指定点时整体落在该点中心", () => {
        const payload = captureClipboard([node("a", 0, 0), node("b", 200, 0)], [], ["a", "b"]);
        const result = materializeClipboard(payload, { makeId, center: { x: 1000, y: 500 } });
        const bounds = clipboardBounds({ ...payload, nodes: result.nodes });
        expect(Math.round((bounds!.left + bounds!.right) / 2)).toBe(1000);
        expect(Math.round((bounds!.top + bounds!.bottom) / 2)).toBe(500);
    });

    test("dx/dy 平移，坐标取整", () => {
        const payload = captureClipboard([node("a", 10.4, 20.6)], [], ["a"]);
        const result = materializeClipboard(payload, { makeId, dx: 5, dy: -3 });
        expect(result.nodes[0].position).toEqual({ x: 15, y: 18 });
    });

    test("分组一起复制时 groupId 重映射", () => {
        const group = node("g", 0, 0, { type: "group", width: 600, height: 400 });
        const child = node("c", 40, 40, { metadata: { groupId: "g" } });
        const payload = captureClipboard([group, child], [], ["g", "c"]);
        const result = materializeClipboard(payload, { makeId });
        const pastedChild = result.nodes.find((n) => n.id === "copy-c")!;
        expect(pastedChild.metadata?.groupId).toBe("copy-g");
    });

    test("分组没被复制时摘掉 groupId，不挂到原分组上", () => {
        const child = node("c", 40, 40, { metadata: { groupId: "g" } });
        const payload = captureClipboard([child], [], ["c"]);
        const result = materializeClipboard(payload, { makeId });
        expect(result.nodes[0].metadata?.groupId).toBeUndefined();
    });
});

describe("parseClipboardPayload", () => {
    test("合法 JSON 能读回节点与连线", () => {
        const payload = captureClipboard([node("a")], [], ["a"]);
        const parsed = parseClipboardPayload(JSON.stringify(payload));
        expect(parsed?.nodes[0].id).toBe("a");
    });

    test("脏数据一律返回 null，不抛错", () => {
        expect(parseClipboardPayload(null)).toBeNull();
        expect(parseClipboardPayload("{")).toBeNull();
        expect(parseClipboardPayload("[]")).toBeNull();
        expect(parseClipboardPayload('{"nodes":[]}')).toBeNull();
        expect(parseClipboardPayload('{"nodes":[{"id":"a","type":"text"}],"connections":[]}')).not.toBeNull();
    });
});
