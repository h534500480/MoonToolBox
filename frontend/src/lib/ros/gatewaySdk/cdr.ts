// 功能说明：基于本组件字段定义读写 ROS2 CDR；不依赖 rosbridge、ROSLIB 或业务解析器。
export type Field = [string,string,number?];
export interface Schemas { schema_version:number; types:Record<string,Field[]> }
const widths:Record<string,number>={bool:1,int8:1,uint8:1,int16:2,uint16:2,int32:4,uint32:4,int64:8,uint64:8,float32:4,float64:8};
const textDecoder=new TextDecoder("utf-8",{fatal:true}), textEncoder=new TextEncoder();

export class CdrCodec {
  constructor(public readonly schemas:Schemas,public readonly maximum=64*1024*1024) {}
  // 功能：解码保留字段名及原始字节；字节数组是视图，Worker 消费完再确认消息。
  decode(type:string,data:Uint8Array):any {
    if(data.byteLength<4 || data.byteLength>this.maximum || data[0]!==0 || ![0,1].includes(data[1])) throw Error("不支持的 CDR 表示");
    const little=data[1]===1,v=new DataView(data.buffer,data.byteOffset,data.byteLength); let offset=4;
    const reserve=(size:number,alignment=size)=>{offset=4+Math.ceil((offset-4)/alignment)*alignment; const start=offset;
      offset+=size; if(offset>data.length) throw Error("CDR 截断"); return start;};
    const scalar=(t:string):any=>{
      if(t==="string") {const n=v.getUint32(reserve(4),little); if(!n || n>1024*1024) throw Error("字符串长度无效");
        const start=reserve(n,1); if(data[start+n-1]!==0) throw Error("字符串缺少结束符"); return textDecoder.decode(data.subarray(start,start+n-1));}
      const size=widths[t]; if(!size) throw Error("未知基本类型"); const p=reserve(size);
      switch(t) {case "bool": if(v.getUint8(p)>1) throw Error("布尔值无效"); return !!v.getUint8(p);
        case "int8":return v.getInt8(p); case "uint8":return v.getUint8(p);
        case "int16":return v.getInt16(p,little); case "uint16":return v.getUint16(p,little);
        case "int32":return v.getInt32(p,little); case "uint32":return v.getUint32(p,little);
        case "int64":return v.getBigInt64(p,little); case "uint64":return v.getBigUint64(p,little);
        case "float32":return v.getFloat32(p,little); case "float64":return v.getFloat64(p,little);}
    };
    const message=(t:string,depth=0):any=>{
      if(depth>32 || !this.schemas.types[t]) throw Error("消息定义缺失或嵌套过深："+t);
      const result:Record<string,any>={};
      for(const [name,itemType,length] of this.schemas.types[t]) {
        const item=()=>this.schemas.types[itemType]?message(itemType,depth+1):scalar(itemType);
        if(length===undefined) result[name]=item();
        else {const count=length<0?v.getUint32(reserve(4),little):length;
          if(count>16*1024*1024 || count>data.length-offset) throw Error("序列长度超限");
          if(itemType==="uint8" || itemType==="int8") {const start=reserve(count,1); result[name]=itemType==="uint8"?data.subarray(start,start+count):new Int8Array(data.buffer,data.byteOffset+start,count);}
          else {if(count>1000000) throw Error("结构数组超限"); const list=[]; for(let i=0;i<count;++i) list.push(item()); result[name]=list;}
        }
      }
      return result;
    };
    const result=message(type); if(offset!==data.length) throw Error("CDR 含有未消费字节"); return result;
  }
  // 功能：按同一字段顺序编码；必须提供完整消息，不替用户猜测 frame、时间或高度。
  encode(type:string,value:any):Uint8Array {
    let data=new Uint8Array(1024),v=new DataView(data.buffer),offset=4; data[1]=1;
    const reserve=(size:number,alignment=size)=>{offset=4+Math.ceil((offset-4)/alignment)*alignment; const start=offset; offset+=size;
      if(offset>this.maximum) throw Error("CDR 超限");
      if(offset>data.length) {const next=new Uint8Array(Math.min(this.maximum,Math.max(offset,data.length*2))); next.set(data); data=next; v=new DataView(data.buffer);} return start;};
    const scalar=(t:string,x:any)=>{
      if(t==="string") {if(typeof x!=="string") throw Error("字符串字段无效"); const bytes=textEncoder.encode(x); if(bytes.length>=1024*1024) throw Error("字符串超限");
        const n=reserve(4); v.setUint32(n,bytes.length+1,true); const p=reserve(bytes.length+1,1); data.set(bytes,p); return;}
      const size=widths[t]; if(!size || x===undefined || x===null) throw Error("缺少基本字段"); const p=reserve(size);
      if(t==="bool") {if(typeof x!=="boolean") throw Error("布尔字段无效"); v.setUint8(p,x?1:0);return;}
      if(t==="int64" || t==="uint64") {if(typeof x==="number" && !Number.isSafeInteger(x)) throw Error("整数精度丢失");
        const big=BigInt(x); if(t==="uint64") v.setBigUint64(p,big,true); else v.setBigInt64(p,big,true); return;}
      if(typeof x!=="number" || !Number.isFinite(x)) throw Error("数值字段无效");
      if(!t.startsWith("float")) {const bits=size*8,min=t.startsWith("u")?0:-(2**(bits-1)),max=t.startsWith("u")?2**bits-1:2**(bits-1)-1;
        if(!Number.isInteger(x) || x<min || x>max) throw Error("整数越界");}
      switch(t) {case "int8":v.setInt8(p,x);break;case "uint8":v.setUint8(p,x);break;
        case "int16":v.setInt16(p,x,true);break;case "uint16":v.setUint16(p,x,true);break;
        case "int32":v.setInt32(p,x,true);break;case "uint32":v.setUint32(p,x,true);break;
        case "float32":v.setFloat32(p,x,true);break;case "float64":v.setFloat64(p,x,true);break;}
    };
    const message=(t:string,x:any,depth=0)=>{
      if(depth>32 || !this.schemas.types[t] || !x || typeof x!=="object") throw Error("消息结构无效："+t);
      for(const [name,itemType,length] of this.schemas.types[t]) {
        const item=(y:any)=>this.schemas.types[itemType]?message(itemType,y,depth+1):scalar(itemType,y);
        if(length===undefined) item(x[name]);
        else {const values=x[name]; if(!values || typeof values.length!=="number") throw Error("数组字段缺失");
          if(length>=0 && values.length!==length) throw Error("定长数组长度错误");
          if(values.length>16*1024*1024) throw Error("数组超限");
          if(length<0) {const p=reserve(4); v.setUint32(p,values.length,true);}
          if(itemType==="uint8" && values instanceof Uint8Array) {const p=reserve(values.length,1);data.set(values,p);}
          else for(const element of values) item(element);
        }
      }
    };
    message(type,value); return data.slice(0,offset);
  }
}
