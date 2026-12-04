/** Renderiza un componente real en otro viewport, conservando estilos Shadow DOM Ionic. */
export async function renderizarEnViewport(root: HTMLElement,ancho: number,alto=800): Promise<HTMLIFrameElement> {
  const frame=document.createElement('iframe');
  frame.style.cssText=`width:${ancho}px;height:${alto}px;border:0;position:absolute;top:0;left:0;`;
  const cargado=new Promise<void>(resolve => frame.onload=() => resolve());
  frame.srcdoc='<!doctype html><html><head></head><body class="gestor-ui" style="margin:0"></body></html>';
  document.body.append(frame); await cargado;
  const doc=frame.contentDocument!;
  const style=doc.createElement('style');
  style.textContent=Array.from(document.styleSheets).flatMap(s => Array.from(s.cssRules,r => r.cssText)).join('\n');
  doc.head.append(style);
  const shadows=Array.from(root.querySelectorAll<HTMLElement>('*')).flatMap(el => el.shadowRoot? [{
    root: el.shadowRoot,css: el.shadowRoot.adoptedStyleSheets.flatMap(s => Array.from(s.cssRules,r => r.cssText)).join('\n')
  }]:[]);
  root.style.cssText=`display:block;height:${alto}px`; doc.body.append(root);
  for(const shadow of shadows) { const st=doc.createElement('style'); st.textContent=shadow.css; shadow.root.append(st); }
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  return frame;
}
