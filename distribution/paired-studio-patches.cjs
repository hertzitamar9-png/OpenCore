module.exports = function patchPairedStudios(app, replaceOnce) {
  app = replaceOnce(app, 'd==="music"?i.jsx(Mj,',
    'globalThis.__OPENCORE_PHONE__&&["music","audio","assets","media","learning"].includes(d)?$pairedStudio(d):d==="music"?i.jsx(Mj,');
  for (const [action, label] of [
    ['dp(f.id,h).catch(g=>e(String(g)))', 'Open folder'],
    ['dp(b.id,m).catch(g=>n(String(g)))', 'Open output folder'],
  ]) {
    const button = action + ',children:[i.jsx(on,{size:14}),';
    app = replaceOnce(app, button + JSON.stringify(label),
      button + 'globalThis.__OPENCORE_MOBILE__?"Open on phone":' + JSON.stringify(label));
  }
  return app + `
function $pairedStudio(view){
  const title={music:"Music Studio",audio:"Audio Studio",assets:"Assets Studio",media:"Media Studio",learning:"Learning Studio"}[view];
  return i.jsxs("section",{className:"audio-card phone-execution-card",children:[
    i.jsx("h2",{children:title}),
    i.jsx("p",{children:"The studio runtimes for this workspace run on your PC. Connect your PC to use the studio here."}),
    i.jsx("button",{type:"button",onClick:()=>globalThis.__opencoreExecutionSettings?.(),children:"Choose Paired PC"})
  ]});
}
`;
};
