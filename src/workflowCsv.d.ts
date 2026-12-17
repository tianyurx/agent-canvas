declare module 'papaparse' {
 const csv:{parse(input:string,options:{preview:number;delimiter:string;skipEmptyLines:boolean}):{data:string[][];errors:{type:string}[]}}
 export default csv
}
