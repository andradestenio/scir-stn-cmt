const APP_SOURCE = "scir-hospub-app-v1";
const CONNECTOR_SOURCE = "scir-hospub-connector-v1";
const CONNECTOR_VERSION = "1.8.5";

function sendToPage(message){
  window.postMessage({source:CONNECTOR_SOURCE,version:CONNECTOR_VERSION,...message},window.location.origin);
}

// Leitura de e-mail pelo webmail: repassa pedidos da página do SCIR ao conector.
window.addEventListener("message",event => {
  if(event.source !== window || event.origin !== window.location.origin) return;
  const message = event.data;
  if(!message || message.source !== APP_SOURCE || !["EMAIL_LIST","EMAIL_RAW","EMAIL_SEND","WHATSAPP_CONFIG","WHATSAPP_DISABLE","WA_FETCH","WA_CONFIG","WA_OPEN","WA_SEND"].includes(message.type)) return;
  const requestId = String(message.requestId || "");
  try{
    chrome.runtime.sendMessage({source:"scir-content",type:message.type,payload:message.payload || {}},response => {
      const failure = chrome.runtime.lastError;
      sendToPage({type:"EMAIL_RESPONSE",requestId,
        ...(failure ? {ok:false,code:"extension",error:"Recarregue o conector em chrome://extensions e tente novamente."} : response || {ok:false,error:"Sem resposta do conector."})});
    });
  }catch{
    // Conector atualizado/recarregado depois que esta página abriu.
    sendToPage({type:"EMAIL_RESPONSE",requestId,ok:false,code:"extension",error:"O conector do Chrome foi atualizado: recarregue esta página (F5)."});
  }
});

window.addEventListener("message",event => {
  if(event.source !== window || event.origin !== window.location.origin) return;
  const message = event.data;
  if(!message || message.source !== APP_SOURCE || message.type !== "HOSPUB_SCAN_REQUEST") return;
  try{
    chrome.runtime.sendMessage({
      source:"scir-content",
      type:"HOSPUB_SCAN_REQUEST",
      requestId:String(message.requestId || "")
    },() => void chrome.runtime.lastError);
  }catch{ /* conector recarregado: a página precisa de F5 */ }
});

chrome.runtime.onMessage.addListener(message => {
  if(!message || message.target !== "scir-content") return;
  if(message.type === "SCAN_STATUS"){
    sendToPage({
      type:"SCAN_STATUS",
      status:message.status,
      message:message.message,
      requestId:message.requestId
    });
  }
  if(message.type === "WA_UPDATED"){
    sendToPage({type:"WA_UPDATED"});
  }
  if(message.type === "CENSUS_RESULT"){
    sendToPage({type:"CENSUS_RESULT",payload:message.payload,requestId:message.requestId});
  }
});

sendToPage({type:"CONNECTOR_READY",features:["hospub","email","whatsapp","email-send","email-attach","wa-groups","wa-send"]});
document.addEventListener("DOMContentLoaded",() => sendToPage({type:"CONNECTOR_READY",features:["hospub","email","whatsapp","email-send","email-attach","wa-groups","wa-send"]}),{once:true});
