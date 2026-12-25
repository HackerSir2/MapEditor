import { _decorator, Color, Component, EventTouch, sp, Graphics, Label, Node, ScrollView, Slider, Toggle, ToggleContainer, tween, UITransform, Vec3, Layers, Vec2, director, loader, Tween, lerp, Button, sys } from 'cc';
const { ccclass, property } = _decorator;

enum MouseStatus {
    Drag = 0,
    Block = 1,
    Mask = 2,
    Clear = 3,
}
interface AStarNode {
    col: number;
    row: number;
    /**从起点走到当前格的实际代价（已经花了多少） */
    g: number;
    /**从当前格到终点的预估代价（估计还要花多少） */
    h: number;
    /**	总代价估计 g + h */
    f: number;
    last: AStarNode | null;
}
enum RoleAnimType {
    IDLE = "idle",
    MOVE = "move",
}
interface MapData {
    /** [oriW, oriH] */
    size: [number, number],
    /** [cellW, cellH] */
    cell: [number, number],
    /** 位打包后的阻挡数据 */
    block: number[],
}
@ccclass('Main')
export class Main extends Component {
    @property(ScrollView)
    scrollView: ScrollView = null;

    @property(Slider)
    slider: Slider = null;

    @property(Graphics)
    graphics: Graphics = null;

    @property(Toggle)
    mapTog: Toggle = null;

    @property(Toggle)
    gridTog: Toggle = null;

    @property(Toggle)
    testTog: Toggle = null;

    @property(Graphics)
    pathGraphics: Graphics = null;

    @property(Node)
    player: Node = null;

    @property(Button)
    btnSet: Button = null;

    @property(Button)
    btnExport: Button = null;

    @property(ToggleContainer)
    mouseStatusContainer: ToggleContainer = null;

    private cols = 0;
    private rows = 0;
    private blockInfoList: number[][] = [];
    private mouseStatus: MouseStatus = MouseStatus.Drag;
    private isPainting = false;
    private isTestMode = false;
    private closeSet: Set<string> = new Set();

    private oriW: number;
    private oriH: number;
    private playerOriScale: Vec3;
    private viewW = 0;
    private viewH = 0;
    private cellW = 50;
    private cellH = 50;
    private minScale: number = 1;
    private maxScale: number = 1;
    private mapScale: number = 1;

    private fromNode: AStarNode | null = null;
    private toNode: AStarNode | null = null;
    private pathList: AStarNode[] = [];

    private openList: AStarNode[] = [];
    private allNodes: Map<string, AStarNode> = new Map();
    private readonly DIRS = [
        [1, 0], [-1, 0], [0, 1], [0, -1],
        [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];
    /** 朝向：1 = 朝右，-1 = 朝左 */
    private playerFace: number = 1;
    /** 每秒走多少格（原来 0.2s/格 = 5 格/秒） */
    private moveSpeed: number = 5;
    //** 当前走向 pathList 的第几格 */
    private pathIndex: number = 0;
    private isMoving: boolean = false;
    /** 一个 32bit 整数存 16 个状态码（每个 2bit） */
    private readonly VALID_BIT = 16;
    start() {
        let viewTrans = this.scrollView.getComponent(UITransform);
        let contentTrans = this.scrollView.content.getComponent(UITransform);

        this.oriW = contentTrans.width;
        this.oriH = contentTrans.height;
        this.viewW = viewTrans.width;
        this.viewH = viewTrans.height;
        this.cols = Math.ceil(this.oriW / this.cellW);
        this.rows = Math.ceil(this.oriH / this.cellH);

        this.blockInfoList = Array.from({ length: this.cols }, () => Array(this.rows).fill(0));
        // 绑定四个单选框
        const statusToggles = this.mouseStatusContainer.toggleItems;
        statusToggles.forEach((tog, index) => {
            tog.node.on(Toggle.EventType.TOGGLE, () => {
                tog.isChecked && this.onMouseStatusChange(index as MouseStatus);
            }, this);
        })

        // 默认选中第一个：拖动
        if (statusToggles.length > 0) {
            if (!statusToggles.some(t => { return t.isChecked })) {
                statusToggles[0].isChecked = true;
            }
            this.onMouseStatusChange(MouseStatus.Drag);
        }

        this.minScale = Math.max(this.viewW / this.oriW, this.viewH / this.oriH);
        this.maxScale = 1;
        this.playerOriScale = this.player.scale.clone();
        this.onScaleChange(this.slider);

        this.mapTog.node.on(Toggle.EventType.TOGGLE, (tog: Toggle) => {
            this.scrollView.content.active = tog.isChecked;
        }, this);
        this.gridTog.node.on(Toggle.EventType.TOGGLE, (tog: Toggle) => {
            this.graphics.node.active = tog.isChecked;
        }, this);
        this.testTog.node.on(Toggle.EventType.TOGGLE, (tog: Toggle) => {
            this.isTestMode = tog.isChecked;
            this.testTog.node.getChildByName("Label").getComponent(Label).string = this.isTestMode ? "测试模式" : "编辑模式";
            this.setEditEnabled(!this.isTestMode);
        }, this);
        this.mapTog.isChecked = true;
        this.gridTog.isChecked = true;
        this.testTog.isChecked = false;

        // 绑定地图触摸事件
        const content = this.scrollView.content;
        content.on(Node.EventType.TOUCH_START, this.onMapTouchStart, this);
        content.on(Node.EventType.TOUCH_MOVE, this.onMapTouchMove, this);
        content.on(Node.EventType.TOUCH_END, this.onMapTouchEnd, this);
        content.on(Node.EventType.TOUCH_CANCEL, this.onMapTouchEnd, this);

        this.player.on(Node.EventType.TOUCH_START, this.onPlayerTouchStart, this);
        this.player.on(Node.EventType.TOUCH_MOVE, this.onPlayerTouchMove, this);

        //init player pos
        this.scheduleOnce(() => {
            this.initPlayerPos();
        }, 0)
    }
    private initPlayerPos() {
        const contentTrans = this.scrollView.content.getComponent(UITransform);
        const viewTrans = this.scrollView.getComponent(UITransform);
        if (!contentTrans || !viewTrans) {
            return;
        }
        const wpsCenter = viewTrans.convertToWorldSpaceAR(new Vec3(0, 0, 0));
        const local = contentTrans.convertToNodeSpaceAR(wpsCenter);

        const [col, row] = this.localPosToCell(local.x, local.y, local.z);
        const [x, y] = this.cellToCenter(col, row);
        this.player.setPosition(x, y, 0);
        this.fromNode = this.createAStarNode(col, row);
        console.log(`[${col}, ${row}]`);
    }
    private onMapSet() {
        //TODO
        console.log("onMapSet excute")
    }
    private onMapDataExport() {
        //TODO
        console.log("onMapDataExport excute")
    }
    private onScaleChange(slider: Slider) {
        let t = Math.max(0, Math.min(1, slider.progress));
        let trans = this.scrollView.content.getComponent(UITransform);

        const oldScale = this.mapScale;
        this.mapScale = this.minScale + t * (this.maxScale - this.minScale);
        const ratio = this.mapScale / oldScale;
        const pos = this.player.position;

        //显示地图宽高
        trans.width = this.mapScale * this.oriW;
        trans.height = this.mapScale * this.oriH;
        this.updatePlayerScale();
        this.drawGrid();
        this.player.setPosition(pos.x * ratio, pos.y * ratio, pos.z);
        this.pathList.length > 0 && this.drawPath();
    }
    private drawGrid() {
        const contentTrans = this.scrollView.content.getComponent(UITransform);
        const w = contentTrans.width;
        const h = contentTrans.height;

        // 根据锚点算出本地坐标边界
        const left = -w * contentTrans.anchorPoint.x;
        const right = w * (1 - contentTrans.anchorPoint.x);
        const bottom = -h * contentTrans.anchorPoint.y;
        const top = h * (1 - contentTrans.anchorPoint.y);

        this.graphics.clear();

        //1.先画阻挡/遮罩填充
        for (let col = 0; col < this.blockInfoList.length; col++) {
            for (let row = 0; row < this.blockInfoList[col].length; row++) {
                const st = this.blockInfoList[col][row];

                if (st === 0) continue;

                const x = left + col * this.stepX;
                const y = bottom + row * this.stepY;
                const cw = Math.min(this.stepX, right - x);
                const ch = Math.min(this.stepY, top - y);

                if (cw <= 0 || ch <= 0) continue;

                this.graphics.rect(x, y, cw, ch);
                this.graphics.fillColor = st === 1 ? new Color(255, 0, 0, 120) : new Color(0, 0, 255, 120);
                this.graphics.fill();
            }
        }

        this.graphics.strokeColor = new Color("#FF0000");
        this.graphics.lineWidth = 2;

        // 竖线
        for (let x = left + this.stepX; x < right; x += this.stepX) {
            this.graphics.moveTo(x, bottom);
            this.graphics.lineTo(x, top);
        }

        // 横线
        for (let y = bottom + this.stepY; y < top; y += this.stepY) {
            this.graphics.moveTo(left, y);
            this.graphics.lineTo(right, y);
        }
        this.graphics.stroke();
    }
    private onMouseStatusChange(status: MouseStatus) {
        this.mouseStatus = status;
        this.isPainting = false;

        const canScroll = status === MouseStatus.Drag;
        this.scrollView.horizontal = canScroll;
        this.scrollView.vertical = canScroll;
    }
    private onMapTouchStart(event: EventTouch) {
        if (this.isTestMode) {
            return;
        }
        if (this.mouseStatus === MouseStatus.Drag) return;
        this.isPainting = true;
        this.printCell(event);
    }
    private onMapTouchMove(event: EventTouch) {
        if (this.isTestMode) return;
        if (!this.isPainting || this.mouseStatus === MouseStatus.Drag) return;
        this.isPainting = true;
        this.printCell(event);
    }
    private onMapTouchEnd(event: EventTouch) {
        if (this.isTestMode) {
            this.onTestMapClick(event);
            return;
        }
        this.isPainting = false;
    }
    private onTestMapClick(event: EventTouch) {
        const tarPos = this.getCellPosByEvent(event);
        if (!tarPos) return;

        const starPos = this.player.position;
        const curCell = this.localPosToCell(starPos.x, starPos.y, starPos.z);
        if (starPos) {
            this.fromNode = this.createAStarNode(curCell[0], curCell[1]);
        }

        const [col, row] = tarPos;
        this.toNode = this.createAStarNode(col, row);
        this.runAStar();
        this.startMove();
    }
    private onPlayerTouchStart(event: EventTouch) {
        if (this.isTestMode) {
            this.updatePlayerStart(event);
            return;
        }
    }
    private onPlayerTouchMove(event: EventTouch) {
        if (this.isTestMode) {
            this.updatePlayerStart(event);
            return;
        }
    }
    private printCell(event: EventTouch) {
        let pos = this.getCellPosByEvent(event);
        if (!pos) {
            return;
        }
        const [col, row] = pos;
        let value = 0;
        switch (this.mouseStatus) {
            case MouseStatus.Block:
                value = 1;
                break;
            case MouseStatus.Mask:
                value = 2
                break;
            case MouseStatus.Clear:
                value = 0;
                break;
            default:
                break;
        }
        if (this.blockInfoList[col][row] === value) {
            return;
        }
        this.blockInfoList[col][row] = value;
        this.drawGrid();
    }
    private updatePlayerStart(event: EventTouch) {
        const pos = this.getCellPosByEvent(event);
        if (!pos) return;

        this.pathGraphics.clear();
        const [col, row] = pos;
        this.fromNode = this.createAStarNode(col, row);

        const [x, y] = this.cellToCenter(col, row);
        this.player.setPosition(x, y, 0);
    }
    private getCellPosByEvent(event: EventTouch): [number, number] | null {
        const trans = this.scrollView.content.getComponent(UITransform);
        if (!trans) {
            return null;
        }

        const uiPos = event.getUILocation();
        const local = trans.convertToNodeSpaceAR(new Vec3(uiPos.x, uiPos.y, 0));
        return this.localPosToCell(local.x, local.y, local.z);
    }
    /**
     * localX、localY、localZ 均是以this.scrollView.content锚点为中心的局部坐标
     * @param localX 
     * @param localY 
     * @param localZ 
     * @returns 
     */
    private localPosToCell(localX: number, localY: number, localZ: number = 0): [number, number] | null {
        const trans = this.scrollView.content.getComponent(UITransform);
        if (!trans) {
            return null;
        }

        const left = -trans.width * trans.anchorPoint.x;
        const bottom = -trans.height * trans.anchorPoint.y;

        const col = Math.floor((localX - left) / this.stepX);
        const row = Math.floor((localY - bottom) / this.stepY);

        if (col < 0 || col >= this.cols) {
            return null;
        }
        if (row < 0 || row >= this.rows) {
            return null;
        }
        return [col, row];
    }
    //加格子坐标转本地坐标的方法
    private cellToLeftBottom(col: number, row: number): [number, number] {
        const trans = this.scrollView.content.getComponent(UITransform);
        const left = -trans.width * trans.anchorPoint.x;
        const bottom = -trans.height * trans.anchorPoint.y;

        return [left + this.stepX * col, bottom + this.stepY * row];
    }
    private cellToCenter(col: number, row: number): [number, number] {
        const trans = this.scrollView.content.getComponent(UITransform);
        const left = -trans.width * trans.anchorPoint.x;
        const bottom = -trans.height * trans.anchorPoint.y;

        return [left + (col + 0.5) * this.stepX, bottom + (row + 0.5) * this.stepY];
    }
    private setEditEnabled(enabled: boolean) {
        this.mouseStatusContainer.node.active = enabled;
        this.isPainting = false;
        if (enabled) {
            this.onMouseStatusChange(this.mouseStatus);
            return;
        }
        // 测试模式先禁用滚动，避免点击和拖动角色冲突
        this.scrollView.horizontal = false;
        this.scrollView.vertical = false;
    }
    private key(col: number, row: number): string {
        return `${col},${row}`;
    }
    private createAStarNode(col: number, row: number): AStarNode {
        return {
            col,
            row,
            g: 0,
            h: 0,
            f: 0,
            last: null,
        };
    }
    private heuristic(a: AStarNode, b: AStarNode) {
        /**曼哈顿距离计算 */
        // return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);

        /***octile 公式 */
        const dx = Math.abs(a.col - b.col);
        const dy = Math.abs(a.row - b.row);
        return Math.max(dx, dy) + 0.4 * Math.min(dx, dy);
    }
    private isInMap(col: number, row: number): boolean {
        return col >= 0 && row >= 0 && col < this.cols && row < this.rows;
    }
    private isBlocked(col: number, row: number): boolean {
        return this.blockInfoList[col][row] === 1;
    }
    private isWalkAble(col: number, row: number): boolean {
        if (!this.isInMap(col, row)) {
            return false;
        }
        // 阻挡格子不能走
        if (this.isBlocked(col, row)) {
            return false;
        }
        if (this.closeSet.has(`${col},${row}`)) {
            return false;
        }
        return true;
    }

    private searchRound(cur: AStarNode) {
        for (const dir of this.DIRS) {
            const dx = dir[0];
            const dy = dir[1];
            const nc = cur.col + dx;
            const nr = cur.row + dy;

            if (!this.isInMap(nc, nr)) continue;
            if (this.isBlocked(nc, nr)) continue;

            // 斜向移动时防止穿墙角
            if (dx !== 0 && dy !== 0) {
                if (this.isBlocked(cur.col + dx, cur.row)) continue;
                if (this.isBlocked(cur.col, cur.row + dy)) continue;
            }

            const k = this.key(nc, nr);
            if (this.closeSet.has(k)) continue;

            let node = this.allNodes.get(k);
            if (!node) {
                node = this.createAStarNode(nc, nr);
                this.allNodes.set(k, node);
            }

            const cost = dx !== 0 && dy !== 0 ? 1.4 : 1;
            const newG = cur.g + cost;

            if (node.g !== 0 && newG >= node.g) continue;

            node.last = cur;
            node.g = newG;
            node.h = this.heuristic(node, this.toNode);
            node.f = node.g + node.h;

            if (!this.openList.includes(node)) {
                this.openList.push(node);
            }
        }
    }
    private runAStar() {
        if (!this.fromNode || !this.toNode) return;

        this.openList = [this.fromNode];
        this.pathList.length = 0;
        this.closeSet.clear();
        this.allNodes.clear();
        this.allNodes.set(this.key(this.fromNode.col, this.fromNode.row), this.fromNode);

        while (this.openList.length > 0) {
            // 降序排序，然后 pop 取 f 最小的
            this.openList.sort((a, b) => b.f - a.f);
            const cur = this.openList.pop();

            if (cur.col === this.toNode.col && cur.row === this.toNode.row) {
                this.pathList = this.backTrack(cur);
                this.drawPath();
                console.log('路径长度:', this.pathList.length);
                return;
            }

            this.closeSet.add(this.key(cur.col, cur.row));
            this.searchRound(cur);
        }

        this.drawPath();
        console.log('找不到路径');
    }
    private backTrack(end: AStarNode): AStarNode[] {
        const path: AStarNode[] = [];
        let cur: AStarNode | null = end;

        while (cur) {
            path.unshift(cur);
            cur = cur.last;
        }

        return path;
    }
    private drawPath() {
        this.pathGraphics.clear();

        const trans = this.scrollView.content.getComponent(UITransform);
        const right = trans.width * (1 - trans.anchorPoint.x);
        const top = trans.height * (1 - trans.anchorPoint.y);

        // 1. 画绿色路径格子
        for (const node of this.pathList) {
            const [x, y] = this.cellToLeftBottom(node.col, node.row);
            const w = Math.min(this.stepX, right - x);
            const h = Math.min(this.stepY, top - y);

            if (w <= 0 || h <= 0) continue;

            this.pathGraphics.rect(x, y, w, h);
            this.pathGraphics.fillColor = new Color(0, 255, 0, 100);
            this.pathGraphics.fill();
        }

        // 2. 画中心点轨迹线
        this.pathGraphics.strokeColor = new Color(0, 255, 0, 255);
        this.pathGraphics.lineWidth = this.mapScale * 4;

        for (let i = 1; i < this.pathList.length; i++) {
            const pre = this.pathList[i - 1];
            const cur = this.pathList[i];

            const [x1, y1] = this.cellToCenter(pre.col, pre.row);
            const [x2, y2] = this.cellToCenter(cur.col, cur.row);

            this.pathGraphics.moveTo(x1, y1);
            this.pathGraphics.lineTo(x2, y2);
        }
        this.pathGraphics.stroke();
    }
    private startMove() {
        this.pathIndex = 0;
        this.isMoving = this.pathList.length > 0;
        const ske = this.player.getComponent(sp.Skeleton);
        ske.setAnimation(0, RoleAnimType.MOVE, true);
    }
    private finishMove() {
        this.isMoving = false;
        const ske = this.player.getComponent(sp.Skeleton);
        ske.clearAnimation();
        ske.setAnimation(0, RoleAnimType.IDLE, true);
    }
    protected update(dt: number): void {
        if (!this.isMoving) return;

        const node = this.pathList[this.pathIndex];
        if (!node) {
            this.finishMove();
            return;
        }

        const [tx, ty] = this.cellToCenter(node.col, node.row);
        const cur = this.player.position;
        const dx = tx - cur.x;
        const dy = ty - cur.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        dx > 0 && this.setPlayerFace(1);
        dx < 0 && this.setPlayerFace(-1);

        // 每帧走的距离 = 格宽 × 缩放 × 每秒格数 × dt
        const step = this.cellW * this.mapScale * this.moveSpeed * dt;
        if (step >= dist) {
            // 到达本格中心
            this.player.setPosition(tx, ty, 0);
            this.fromNode = node;
            this.pathIndex++;
            if (this.pathIndex >= this.pathList.length) {
                this.finishMove();
                return;
            }
            return;
        }
        // 匀速朝目标推进
        this.player.setPosition(
            cur.x + (dx / dist) * step,
            cur.y + (dy / dist) * step,
            cur.z,
        )
    }
    private updatePlayerScale() {
        this.player.setScale(
            this.playerOriScale.x * this.mapScale * this.playerFace,
            this.playerOriScale.y * this.mapScale,
            this.playerOriScale.z * this.mapScale,
        )
    }
    private setPlayerFace(face: number) {
        if (face === this.playerFace) return;
        this.playerFace = face;
        this.updatePlayerScale();
    }
    // 保持格子对应的仍然是原始地图格子
    private get stepX() {
        return this.mapScale * this.cellW;
    }
    private get stepY() {
        return this.mapScale * this.cellH;
    }
    private saveForWebBrowser(json: MapData, fileName: string) {
        if (!sys.isBrowser) return;
        const link = document.createElement("a");
        link.download = fileName;
        link.style.display = "none";

        const blob = new Blob([JSON.stringify(JSON)], { type: "application/json" });
        const url = window.URL.createObjectURL(blob);
        link.href = url;

        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        // 稍后回收，避免下载还没开始就被释放
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    }
}


