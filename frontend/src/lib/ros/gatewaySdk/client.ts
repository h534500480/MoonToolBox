// 功能说明：独立双 WebSocket 客户端；消费完成才确认，重连由调用方决定，命令从不自动重放。
import {CdrCodec,type Schemas} from "./cdr.js";
import {decodeFrame,encodeFrame,type Frame} from "./wire.js";
export interface Channel {id:number;name:string;type:string;direction:"subscribe"|"publish";socket:"control"|"data"}
export interface Options {
  url:string;token:string;rosUrl?:string;websocket?:{control:string;data:string};socketFactory?:(url:string)=>WebSocket;
  consume?:(channel:Channel,packet:ArrayBuffer,isCurrent:()=>boolean)=>Promise<void>;
  onGap?:(reason:string)=>void;onEvent?:(event:any)=>void;onProtocolError?:(reason:string)=>void;
}
export type Consumer=(message:any,frame:Frame)=>void|Promise<void>;
type Pending={resolve:(value:any)=>void;reject:(reason:any)=>void;timer:ReturnType<typeof setTimeout>};
const TEMPORARY_ID=0x80000000;
export class GatewayClient {
  readonly codec:CdrCodec;
  channels:Record<string,Channel>={};
  private control?:WebSocket;private data?:WebSocket;
  private callbacks=new Map<string,Set<Consumer>>();
  private pending=new Map<string,Pending>();
  private publishPending=new Map<string,Pending>();
  private topicPending=new Map<string,Pending>();
  private temporary=new Map<number,{channel:Channel;callback:Consumer}>();
  private sequence=0n;private serviceId=0;private generation=0;
  private ready=false;private failed=true;
  private connecting=false;private wsBase?:string;
  private cancelHandshake?: (reason:string)=>void;
  constructor(public readonly options:Options,schemas:Schemas) {this.codec=new CdrCodec(schemas);}
  private socket(kind:"control"|"data") {const url=new URL(this.options.websocket?.[kind]??("/v1/ros/"+kind),this.wsBase??this.options.url);url.protocol=url.protocol==="https:"||url.protocol==="wss:"?"wss:":"ws:";
    return this.options.socketFactory?.(url.href)??new WebSocket(url.href);}
  // 功能：连接失败只报告缺口；既有订阅可重新登记，发布与服务请求不会重试。
  async connect():Promise<void> {
    if(this.control || this.connecting) throw Error("请先断开旧连接");
    this.connecting=true;
    this.failed=false; const generation=++this.generation;
    try {
      this.wsBase=this.options.rosUrl;
      if(!this.wsBase && !this.options.websocket){const response=await this.http("/v1/capabilities",{signal:AbortSignal.timeout(5000)});const value=await response.json();
        this.wsBase=new URL(value.websocket.control,this.options.url).origin;}
      if(generation!==this.generation)throw Error("连接已取消");
    }catch(error){this.connecting=false;this.fail(String(error));throw error;}
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>fail("连接超时"),7000);
      const fail=(reason:string)=>{if(generation!==this.generation)return;clearTimeout(timeout);this.cancelHandshake=undefined;this.fail(reason);reject(Error(reason));};
      this.cancelHandshake=fail;
      let control: WebSocket;
      try {control=this.control=this.socket("control");}
      catch (error) {fail(String(error));return;}
      control.binaryType="arraybuffer";
      control.onopen=()=>control.send(JSON.stringify({op:"hello",version:1,token:this.options.token}));
      control.onclose=()=>fail("控制连接关闭，订阅存在缺口");control.onerror=()=>fail("控制连接失败");
      control.onmessage=event=>{
        if(generation!==this.generation)return;
        if(typeof event.data!=="string") {void this.receive(event.data,generation).catch(e=>fail(String(e)));return;}
        try {
          const value=JSON.parse(event.data);this.options.onEvent?.(value);
          if(value.op==="hello") {
            this.channels=value.channels;
            const data=this.data=this.socket("data");data.binaryType="arraybuffer";
            data.onopen=()=>data.send(JSON.stringify({op:"attach",ticket:value.ticket}));
            data.onclose=()=>fail("数据连接关闭，订阅存在缺口");data.onerror=()=>fail("数据连接失败");
            data.onmessage=event=>{
              if(generation!==this.generation)return;
              if(typeof event.data==="string") {
                try {const response=JSON.parse(event.data);if(response.op==="attached") {
                  clearTimeout(timeout);this.cancelHandshake=undefined;this.ready=true;this.connecting=false;
                  for(const key of this.callbacks.keys()) this.send({op:"subscribe",channel:this.channel(key).id});
                  resolve();
                }} catch(error) {fail(String(error));}
              } else void this.receive(event.data,generation).catch(e=>fail(String(e)));
            };
          } else if(value.op==="topic_result") {
            if(this.topicPending.has(value.id)) this.settle(this.topicPending,value.id,value.ok,value.subscription??value.error);
            else if(value.ok && Number.isInteger(value.subscription?.id) && value.subscription.id>=TEMPORARY_ID &&
                !this.temporary.has(value.subscription.id)) this.send({op:"unsubscribe",channel:value.subscription.id});
          } else if(value.op==="service_result") this.settle(this.pending,value.id,value.ok,value.response??value.error);
          else if(value.op==="published") this.settle(this.publishPending,String(value.sequence),true,value);
          else if(value.op==="error") this.options.onProtocolError?.("服务端拒绝请求："+value.error);
        } catch(error) {fail(String(error));}
      };
    });
  }
  private settle(map:Map<string,Pending>,key:string,ok:boolean,value:any) {
    const pending=map.get(key);if(!pending)return;map.delete(key);clearTimeout(pending.timer);
    if(ok)pending.resolve(value);else pending.reject(Error(String(value)));
  }
  private fail(reason:string) {
    if(this.failed)return;this.failed=true;this.ready=false;this.connecting=false;
    const control=this.control,data=this.data;this.control=undefined;this.data=undefined;
    if(control){control.onclose=null;control.onerror=null;control.onmessage=null;control.close();}
    if(data){data.onclose=null;data.onerror=null;data.onmessage=null;data.close();}
    for(const map of [this.pending,this.publishPending,this.topicPending]) {for(const [key]of map)this.settle(map,key,false,reason);}
    this.temporary.clear();
    this.options.onGap?.(reason);
  }
  disconnect(){
    if(this.cancelHandshake)this.cancelHandshake("调用方断开连接");
    else this.fail("调用方断开连接");
    ++this.generation;
  }
  private channel(key:string){const channel=this.channels[key];if(!channel)throw Error("通道未登记："+key);return channel;}
  private send(value:any){if(!this.control || this.control.readyState!==1)throw Error("控制连接未就绪");
    if(this.control.bufferedAmount>256*1024)throw Error("控制发送缓存超限");this.control.send(JSON.stringify(value));}
  subscribe(key:string,callback:Consumer):()=>void {
    const set=this.callbacks.get(key)??new Set<Consumer>();const first=set.size===0;
    if(this.ready && first) {const c=this.channel(key);if(c.direction!=="subscribe")throw Error("通道不可订阅");this.send({op:"subscribe",channel:c.id});}
    set.add(callback);this.callbacks.set(key,set);
    return ()=>{
      if(!set.delete(callback) || set.size)return;
      this.callbacks.delete(key);
      if(this.ready) {
        try{this.send({op:"unsubscribe",channel:this.channel(key).id});}
        catch{this.fail("无法取消订阅，连接已断开");}
      }
    };
  }
  // 功能：先取得本连接的临时通道，再启用取帧。断开连接时释放，重连不会自动订阅。
  async subscribeTopic(name:string,type:string,callback:Consumer):Promise<{channel:Channel;unsubscribe:()=>void}> {
    if(!this.ready)throw Error("连接未就绪");
    if(this.topicPending.size>=8)throw Error("正在申请的临时订阅过多");
    const id=String(++this.serviceId),generation=this.generation,result=this.wait(this.topicPending,id);
    try{this.send({op:"open_topic",id,name,type});}catch(error){this.settle(this.topicPending,id,false,error);}
    const channel:Channel=await result;
    if(generation!==this.generation || !this.ready)throw Error("连接已改变");
    if(!Number.isInteger(channel.id) || channel.id<TEMPORARY_ID || channel.id>0xffffffff ||
        channel.name!==name || channel.type!==type || channel.direction!=="subscribe" || channel.socket!=="data")
      throw Error("临时通道响应无效");
    if(this.temporary.has(channel.id))throw Error("此话题已订阅");
    this.temporary.set(channel.id,{channel,callback});
    try{this.send({op:"subscribe",channel:channel.id});}
    catch(error){this.fail("无法开始临时订阅，连接已断开");throw error;}
    return {channel,unsubscribe:()=>{
      if(generation!==this.generation || !this.temporary.delete(channel.id))return;
      if(this.ready) {
        try{this.send({op:"unsubscribe",channel:channel.id});}
        catch{this.fail("无法取消临时订阅，连接已断开");}
      }
    }};
  }
  private async receive(packet:ArrayBuffer,generation:number) {
    if(!(packet instanceof ArrayBuffer))throw Error("必须传输二进制 ArrayBuffer");
    const frame=decodeFrame(packet);if(frame.kind!==1)throw Error("下行帧方向无效");
    const temporary=this.temporary.get(frame.channel);
    const entry=temporary?undefined:Object.entries(this.channels).find(([,c])=>c.id===frame.channel);
    const channel=temporary?.channel??entry?.[1];
    if(!channel) {
      if(frame.channel>=TEMPORARY_ID)return;
      throw Error("未知通道");
    }
    const isCurrent=()=>generation===this.generation && this.ready && (!temporary || this.temporary.get(frame.channel)===temporary);
    if(!isCurrent())return;
    if(this.options.consume) await this.options.consume(channel,packet,isCurrent);
    else {
      const value=temporary && !Object.hasOwn(this.codec.schemas.types,channel.type)?frame.payload:this.codec.decode(channel.type,frame.payload);
      const callbacks=temporary?[temporary.callback]:this.callbacks.get(entry![0])??[];
      for(const callback of callbacks){if(!isCurrent())return;await callback(value,frame);}
    }
    if(isCurrent())this.send({op:"ack",channel:frame.channel,epoch:frame.epoch,sequence:frame.sequence.toString()});
  }
  private wait(map:Map<string,Pending>,id:string,timeout=6000):Promise<any>{return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{map.delete(id);reject(Error("传输确认超时；命令可能已执行，请先对账"));},timeout);
    map.set(id,{resolve,reject,timer});});}
  async publish(key:string,value:any):Promise<any>{if(!this.ready)throw Error("连接未就绪");const channel=this.channel(key);
    if(channel.direction!=="publish")throw Error("通道不可发布");const sequence=++this.sequence;
    const frame=encodeFrame({kind:2,channel:channel.id,epoch:0,sequence,receivedNs:0n,payload:this.codec.encode(channel.type,value)});
    if(frame.byteLength>64*1024 || this.control!.bufferedAmount+frame.byteLength>256*1024)throw Error("发布超限");
    const result=this.wait(this.publishPending,String(sequence));
    try{this.control!.send(frame);}catch(error){this.settle(this.publishPending,String(sequence),false,error);}
    const confirmation=await result;
    if(confirmation.channel!==channel.id)throw Error("发布确认的通道不匹配");
    return confirmation;
  }
  service(key:string,request:unknown={},timeout?:number):Promise<any>{if(!this.ready)throw Error("连接未就绪");if(this.pending.size>=8)throw Error("服务请求超限");
    const id=String(++this.serviceId),result=this.wait(this.pending,id,timeout);
    try{this.send({op:"service",id,service:key,request});}catch(error){this.settle(this.pending,id,false,error);}return result;}
  // 功能：管理接口请求带 Bearer；下载使用原生流，调用方不要对大文件调用 arrayBuffer。
  async http(path:string,init:RequestInit={}):Promise<Response>{const headers=new Headers(init.headers);headers.set("Authorization","Bearer "+this.options.token);
    const result=await fetch(new URL(path,this.options.url),{...init,headers});if(!result.ok && result.status!==304)throw Error(`网关 HTTP ${result.status}: ${await result.text()}`);return result;}
}
