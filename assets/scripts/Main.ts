import { _decorator, Component, Node, ScrollView, Slider, UITransform } from 'cc';
const { ccclass, property } = _decorator;

@ccclass('Main')
export class Main extends Component {
    @property(ScrollView)
    scrollView: ScrollView = null;

    @property(Slider)
    slider: Slider = null;

    private oriW: number;
    private oriH: number;
    private mapW: number;
    private mapH: number;
    private minScale: number;
    private mapScale: number;
    start() {
        let trans = this.scrollView.content.getComponent(UITransform);
        this.oriW = trans.width;
        this.oriH = trans.height;

        this.minScale = Math.min(960 / 2240, 590 / 864)

    }
    update(deltaTime: number) {

    }
    onScaleChange(slider) {

        this.mapScale = slider.progress;
        //显示地图宽高
        this.mapW = this.oriW * this.mapScale;
        this.mapH = this.oriH * this.mapScale;

        let trans = this.scrollView.content.getComponent(UITransform);
        trans.width = this.mapW;
        trans.height = this.mapH;
    }
}


