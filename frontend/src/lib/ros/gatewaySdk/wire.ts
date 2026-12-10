// 功能说明：GW01 固定包头，完整 CDR 保留为字节视图，序号使用 bigint 避免精度损失。
export const HEADER_SIZE = 36;
export interface Frame { kind:number; channel:number; epoch:number; sequence:bigint; receivedNs:bigint; payload:Uint8Array }
export function decodeFrame(packet:ArrayBuffer, maximum=64*1024*1024):Frame {
  if(packet.byteLength<HEADER_SIZE) throw Error("帧头截断");
  const v=new DataView(packet);
  if(v.getUint32(0,true)!==0x31305747 || v.getUint16(4,true)!==1 || v.getUint8(7)!==0 || ![1,2].includes(v.getUint8(6))) throw Error("帧协议无效");
  const length=v.getUint32(32,true);
  if(length>maximum || packet.byteLength!==HEADER_SIZE+length) throw Error("帧长度无效");
  return {kind:v.getUint8(6),channel:v.getUint32(8,true),epoch:v.getUint32(12,true),sequence:v.getBigUint64(16,true),
    receivedNs:v.getBigUint64(24,true),payload:new Uint8Array(packet,HEADER_SIZE)};
}
export function encodeFrame(frame:Frame):ArrayBuffer {
  const result=new ArrayBuffer(HEADER_SIZE+frame.payload.byteLength), v=new DataView(result);
  v.setUint32(0,0x31305747,true); v.setUint16(4,1,true); v.setUint8(6,frame.kind);
  v.setUint32(8,frame.channel,true); v.setUint32(12,frame.epoch,true); v.setBigUint64(16,frame.sequence,true);
  v.setBigUint64(24,frame.receivedNs,true); v.setUint32(32,frame.payload.byteLength,true);
  new Uint8Array(result,HEADER_SIZE).set(frame.payload); return result;
}
