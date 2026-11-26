import { describe, expect, test } from "bun:test";

import { AUTO_LAYOUT_COLUMN_GAP, AUTO_LAYOUT_ROW_GAP, assignLayoutColumns, autoLayoutNodes } from "./auto-layout";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

function node(id: string, x: number, y: number, width = 300, height = 120, type: CanvasNodeData["type"] = CanvasNodeType.Text): CanvasNodeData {
    return { id, type, title: id, position: { x, y }, width, height };
}

function edge(from: string, to: string): CanvasConnection {
    return { id: `${from}->${to}`, fromNodeId: from, toNodeId: to };
}

describe("assignLayoutColumns", () => {
    test("链式连线：A→B→C 分成三列", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 200), node("c", 0, 400)];
        const columns = assignLayoutColumns(nodes, [edge("a", "b"), edge("b", "c")]);
        expect(columns.get("a")).toBe(0);
        expect(columns.get("b")).toBe(1);
        expect(columns.get("c")).toBe(2);
    });

    test("一个上游分叉：两个下游同列", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 200), node("c", 0, 400)];
        const columns = assignLayoutColumns(nodes, [edge("a", "b"), edge("a", "c")]);
        expect(columns.get("b")).toBe(1);
        expect(columns.get("c")).toBe(1);
    });

    test("菱形：D 取最长路径，落在第 2 列而不是第 1 列", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 200), node("c", 0, 400), node("d", 0, 600)];
        const columns = assignLayoutColumns(nodes, [edge("a", "b"), edge("b", "c"), edge("c", "d")]);
        expect(columns.get("d")).toBe(3);
    });

    test("成环不抛错，环上的节点被推到最后一列之后", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 200), node("root", 0, 400)];
        const columns = assignLayoutColumns(nodes, [edge("a", "b"), edge("b", "a"), edge("root", "a")]);
        expect(columns.get("root")).toBe(0);
        // a/b 互为上游，谁也定不下来，统一排到最后（已知最大列 0 的右边一列）
        expect(columns.get("a")).toBe(1);
        expect(columns.get("b")).toBe(1);
    });

    test("同一对节点重复连线只算一条入度", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 200)];
        const columns = assignLayoutColumns(nodes, [edge("a", "b"), edge("a", "b")]);
        expect(columns.get("b")).toBe(1);
    });

    test("自连边被忽略", () => {
        const nodes = [node("a", 0, 0)];
        const columns = assignLayoutColumns(nodes, [edge("a", "a")]);
        expect(columns.get("a")).toBe(0);
    });

    test("分组节点不参与分列", () => {
        const nodes = [node("g", 0, 0, 760, 480, CanvasNodeType.Group), node("a", 100, 100)];
        const columns = assignLayoutColumns(nodes, [edge("g", "a")]);
        expect(columns.has("g")).toBe(false);
        expect(columns.get("a")).toBe(0);
    });
});

describe("autoLayoutNodes", () => {
    test("三列链式：x 逐列右移，同列 y 递增且不重叠", () => {
        const nodes = [node("a", 500, 300, 300, 120), node("b", 100, 50, 400, 200), node("c", 900, 800, 300, 100)];
        const positions = autoLayoutNodes(nodes, [edge("a", "b"), edge("b", "c")]);
        const a = positions.get("a")!;
        const b = positions.get("b")!;
        const c = positions.get("c")!;
        // 锚点是现有内容左上角，整理不应该把内容整体搬走
        expect(a).toEqual({ x: 100, y: 50 });
        expect(b.x).toBe(100 + 300 + AUTO_LAYOUT_COLUMN_GAP);
        expect(c.x).toBe(100 + 400 + AUTO_LAYOUT_COLUMN_GAP + 300 + AUTO_LAYOUT_COLUMN_GAP);
        expect(b.y).toBe(50);
        expect(c.y).toBe(50);
    });

    test("同列多个节点纵向排开，不重叠", () => {
        const nodes = [node("root", 0, 0, 200, 100), node("x", 400, 0, 200, 100), node("y", 400, 10, 200, 100)];
        const positions = autoLayoutNodes(nodes, [edge("root", "x"), edge("root", "y")]);
        const x = positions.get("x")!;
        const y = positions.get("y")!;
        expect(x.x).toBe(y.x);
        expect(y.y - x.y).toBeGreaterThanOrEqual(100 + AUTO_LAYOUT_ROW_GAP - 1);
    });

    test("保留用户原来的上下顺序", () => {
        const nodes = [node("root", 0, 0), node("first", 800, 100), node("second", 400, 600)];
        const positions = autoLayoutNodes(nodes, [edge("root", "first"), edge("root", "second")]);
        // second 原本 y 更大，整理后仍在 first 下面
        expect(positions.get("second")!.y).toBeGreaterThan(positions.get("first")!.y);
    });

    test("孤立节点不互相叠在一起", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 0), node("c", 0, 0)];
        const positions = autoLayoutNodes(nodes, []);
        const ys = [...positions.values()].map((p) => p.y).sort((l, r) => l - r);
        expect(new Set(ys).size).toBe(3);
    });

    test("空画布返回空结果", () => {
        expect(autoLayoutNodes([], []).size).toBe(0);
    });

    test("只有分组节点时不动它们", () => {
        const nodes = [node("g", 40, 60, 760, 480, CanvasNodeType.Group)];
        expect(autoLayoutNodes(nodes, []).size).toBe(0);
    });

    test("环形连线仍能给所有节点一个坐标", () => {
        const nodes = [node("a", 0, 0), node("b", 0, 200), node("c", 0, 400)];
        const positions = autoLayoutNodes(nodes, [edge("a", "b"), edge("b", "a"), edge("b", "c")]);
        expect(positions.size).toBe(3);
        expect(new Set([...positions.values()].map((p) => `${p.x},${p.y}`)).size).toBe(3);
    });
});
