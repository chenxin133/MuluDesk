// Parsing is kept outside the UI thread. A tab switch only decodes that sheet.
import {openWorkbook,extractWorkbookChanges,packSheet} from './workbook-model.mjs'

let book
self.onmessage=({data})=>{
  const {type,index}=data
  try{
    if(type==='changes'){
      self.postMessage({type,...extractWorkbookChanges(data.bytes)})
    }else if(type==='open'){
      book=openWorkbook(data.bytes)
      self.postMessage({type,sheets:book.sheets,active:book.active,styles:book.styles})
    }else if(type==='sheet'){
      const {sheet,transfer}=packSheet(book.load(index))
      self.postMessage({type,index,sheet},transfer)
    }
  }catch(e){
    self.postMessage({type,index,error:e.message||'无法读取工作表'})
  }
}
