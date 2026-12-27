import{s as e}from"./StatusLabel-ClV2aUVD.js";function t(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`).replace(/'/g,`&#39;`)}function n(e,t,n){let r=e instanceof Blob?e:new Blob([e],{type:n}),i=URL.createObjectURL(r),a=document.createElement(`a`);a.href=i,a.download=t,document.body.appendChild(a),a.click(),document.body.removeChild(a),URL.revokeObjectURL(i)}function r(e,t){n(`﻿`+[[`Restaurant`,t],[`Date comptable`,e.dayKey],[`Nombre de ventes`,e.salesCount],[`Ventes annulées`,e.cancelledCount],[`Chiffre d’affaires (hors livraison)`,e.revenue],[`Frais de livraison (à part)`,e.deliveryFeesTotal],[`Total encaissé brut`,e.grossTotal],[`Ventes Espèces`,e.cashSales],[`Ventes Orange Money`,e.orangeMoneySales],[`Ventes Caisse`,e.posSalesTotal],[`Ventes Application`,e.appSalesTotal],[`Dépenses Espèces`,e.expensesCash],[`Dépenses Orange Money`,e.expensesOrangeMoney],[`Total Dépenses`,e.expensesTotal],[`Solde du jour (ventes - dépenses)`,e.dayBalance],[`Taux commission (%)`,e.commissionEnabled?e.commissionRatePercent:0],[`Commission attendue`,e.commissionExpected],[`Commission réglée`,e.commissionPaid],[`Commission réglée en espèces`,e.commissionCashPaid],[`Commission réglée via Orange Money`,e.commissionOmPaid],[`Commission restante à régler`,e.commissionRemaining],[`Net disponible après dépenses & commission`,e.netAfterExpensesAndCommission],[`Panier moyen`,e.averageBasket],[`Fond de caisse`,e.openingFloat],[`Solde espèces théorique`,e.expectedCash],[`Espèces comptées`,e.countedCash??``],[`Écart de caisse`,e.cashGap??``]].map(e=>e.map(e=>`"${String(e).replace(/"/g,`""`)}"`).join(`;`)).join(`
`),`rapport-${e.dayKey}.csv`,`text/csv;charset=utf-8;`)}function i(e,t=`historique-ventes`){n(`﻿`+[[`Ticket`,`Journée`,`Date`,`Source`,`Type`,`Statut`,`Sous-total`,`Livraison`,`Total`,`Paiements`,`Caissier`,`Motif annulation`],...e.map(e=>[e.ticketNumber,e.dayKey,new Date(e.createdAt).toLocaleString(`fr-FR`),e.source,e.type,e.status,e.subtotal,e.deliveryFee,e.total,e.payments.map(e=>`${e.method}:${e.amount}`).join(` | `),e.cashierName||``,e.cancelReason||``])].map(e=>e.map(e=>`"${String(e).replace(/"/g,`""`)}"`).join(`;`)).join(`
`),`${t}.csv`,`text/csv;charset=utf-8;`)}function a(e){let t=new Date().toISOString().replace(/[:.]/g,`-`);n(JSON.stringify(e,null,2),`sauvegarde-innova-${t}.json`,`application/json;charset=utf-8;`)}function o(t,n){return[`${n} — Rapport du ${t.dayKey}`,`Ventes valides : ${t.salesCount} (Annulées : ${t.cancelledCount})`,`Chiffre d'affaires : ${e(t.revenue)}`,`Frais de livraison : ${e(t.deliveryFeesTotal)}`,`Espèces : ${e(t.cashSales)}`,`Orange Money : ${e(t.orangeMoneySales)}`,`Dépenses : ${e(t.expensesTotal)}`,`Solde du jour : ${e(t.dayBalance)}`,...t.commissionEnabled?[`Commission (${t.commissionRatePercent}%) : ${e(t.commissionPaid)} réglés / ${e(t.commissionExpected)} attendus`,`Net après dépenses & commission : ${e(t.netAfterExpensesAndCommission)}`]:[],`Écart de caisse : ${t.cashGap==null?`Non clôturé`:e(t.cashGap)}`].join(`
`)}async function s(r,i,a,s){let c=function(n,r,i,a){let o=i.filter(e=>e.dayKey===n.dayKey&&e.status!==`annulee`),s=a.filter(e=>e.dayKey===n.dayKey),c=t(r.commissionRecipientName||`Innova Group`),l=n.topProducts.length>0?n.topProducts.map(n=>`<tr><td>${t(n.productName)}</td><td style="text-align:right;">${n.quantity}</td><td style="text-align:right;">${t(e(n.revenue))}</td></tr>`).join(``):`<tr><td colspan="3" style="color:#6b6258;">Aucune vente enregistrée</td></tr>`,u=s.length>0?s.map(n=>`<tr><td>${t(new Date(n.paidAt).toLocaleTimeString(`fr-FR`,{hour:`2-digit`,minute:`2-digit`}))}</td><td>${n.paymentMethod===`orange_money`?`Orange Money`:`Espèces caisse`}</td><td>${t(n.reference||`—`)}</td><td>${t(n.paidBy)}</td><td style="text-align:right;font-weight:700;">${t(e(n.commissionAmount))}</td></tr>`).join(``):`<tr><td colspan="5" style="color:#6b6258;">Aucun versement enregistré pour cette journée</td></tr>`,d=o.slice(0,60).map(n=>`<tr><td>${t(n.ticketNumber)}</td><td>${t(new Date(n.createdAt).toLocaleTimeString(`fr-FR`,{hour:`2-digit`,minute:`2-digit`}))}</td><td>${t(n.source)}</td><td>${t(n.cashierName||n.customerName||`—`)}</td><td style="text-align:right;font-weight:600;">${t(e(n.total))}</td></tr>`).join(``);return`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Rapport journalier ${t(n.dayKey)} — ${t(r.name)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; background: #faf8f5; color: #191511; line-height: 1.45; }
  .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; border: 1px solid #e2d9ce; border-radius: 14px; padding: 28px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #191511; padding-bottom: 16px; margin-bottom: 20px; gap: 16px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 20px; font-weight: 800; }
  .meta { font-size: 13px; color: #5c544b; margin-top: 4px; }
  .badge { display: inline-block; background: #191511; color: #fff; font-size: 12px; font-weight: 700; padding: 5px 10px; border-radius: 6px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 22px; }
  .kpi { border: 1px solid #e2d9ce; border-radius: 10px; padding: 12px 14px; background: #faf8f5; }
  .kpi-label { font-size: 12px; color: #5c544b; font-weight: 600; }
  .kpi-val { font-size: 18px; font-weight: 800; margin-top: 4px; font-variant-numeric: tabular-nums; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #5c544b; margin: 22px 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #eee7dd; text-align: left; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #5c544b; background: #faf8f5; }
  .comm-box { border: 1px solid #e2d9ce; border-left: 4px solid #e8590c; border-radius: 8px; padding: 12px 14px; background: #fffaf5; margin: 16px 0; }
  .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2d9ce; font-size: 12px; color: #5c544b; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: none; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <h1>${t(r.name)}</h1>
        <div class="meta">${t(r.address||`Rapport de gestion journalière`)}${r.phone?` · Tél : ${t(r.phone)}`:``}</div>
      </div>
      <div style="text-align:right;">
        <span class="badge">Journée comptable ${t(n.dayKey)}</span>
        <div class="meta">Édité le ${t(new Date().toLocaleString(`fr-FR`))}</div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="kpi-label">Chiffre d’affaires</div><div class="kpi-val">${t(e(n.revenue))}</div></div>
      <div class="kpi"><div class="kpi-label">Livraisons (à part)</div><div class="kpi-val">${t(e(n.deliveryFeesTotal))}</div></div>
      <div class="kpi"><div class="kpi-label">Dépenses</div><div class="kpi-val">${t(e(n.expensesTotal))}</div></div>
      <div class="kpi"><div class="kpi-label">Net après commission</div><div class="kpi-val">${t(e(n.netAfterExpensesAndCommission))}</div></div>
    </div>

    <div class="comm-box">
      <strong>Versement commission ${c} (${n.commissionRatePercent}%)</strong><br/>
      Attendu : ${t(e(n.commissionExpected))} · Réglé : <strong>${t(e(n.commissionPaid))}</strong> · Reste : ${t(e(n.commissionRemaining))}
    </div>

    <h2>Synthèse financière & Caisse</h2>
    <table>
      <tbody>
        <tr><td>Ventes valides / annulées</td><td style="text-align:right;">${n.salesCount} valides · ${n.cancelledCount} annulée(s)</td></tr>
        <tr><td>Encaissements Espèces</td><td style="text-align:right;">${t(e(n.cashSales))}</td></tr>
        <tr><td>Encaissements Orange Money</td><td style="text-align:right;">${t(e(n.orangeMoneySales))}</td></tr>
        <tr><td>Dépenses caisse / Orange Money</td><td style="text-align:right;">${t(e(n.expensesCash))} / ${t(e(n.expensesOrangeMoney))}</td></tr>
        <tr><td>Solde du jour (ventes − dépenses)</td><td style="text-align:right;font-weight:700;">${t(e(n.dayBalance))}</td></tr>
        <tr><td>Fond de caisse initial</td><td style="text-align:right;">${t(e(n.openingFloat))}</td></tr>
        <tr><td>Espèces attendues (après dépenses & commission espèces)</td><td style="text-align:right;font-weight:700;">${t(e(n.expectedCash))}</td></tr>
        <tr><td>Espèces comptées / Écart de caisse</td><td style="text-align:right;font-weight:700;">${n.countedCash==null?`Non clôturé`:t(e(n.countedCash))} / ${n.cashGap==null?`—`:t(e(n.cashGap))}</td></tr>
      </tbody>
    </table>

    <h2>Détail des versements de commission</h2>
    <table>
      <thead><tr><th>Heure</th><th>Moyen</th><th>Référence</th><th>Caissier</th><th style="text-align:right;">Montant</th></tr></thead>
      <tbody>${u}</tbody>
    </table>

    <h2>Meilleures ventes</h2>
    <table>
      <thead><tr><th>Produit</th><th style="text-align:right;">Qté</th><th style="text-align:right;">Total</th></tr></thead>
      <tbody>${l}</tbody>
    </table>

    ${d?`<h2>Tickets encaissés (${Math.min(o.length,60)} sur ${o.length})</h2>
    <table>
      <thead><tr><th>Ticket</th><th>Heure</th><th>Canal</th><th>Opérateur / Client</th><th style="text-align:right;">Total</th></tr></thead>
      <tbody>${d}</tbody>
    </table>`:``}

    <div class="footer">
      <span>Destinataire patron : ${t(r.whatsappOwnerNumber||`Non renseigné`)}</span>
      <span>Document de gestion interne · Non certifié fiscalement</span>
    </div>
  </div>
</body>
</html>`}(r,i,a,s),l=`rapport-${(i.name||`restaurant`).toLowerCase().replace(/[^a-z0-9]+/g,`-`).replace(/^-|-$/g,``)||`restaurant`}-${r.dayKey}.html`,u=new Blob([c],{type:`text/html;charset=utf-8`});if(typeof navigator<`u`&&typeof navigator.share==`function`)try{let e=new File([u],l,{type:`text/html`});if(!navigator.canShare||navigator.canShare({files:[e]}))return await navigator.share({files:[e],title:`Rapport du ${r.dayKey} — ${i.name}`,text:o(r,i.name)}),{mode:`shared`}}catch(e){if(e?.name===`AbortError`)return{mode:`downloaded`}}return n(u,l,`text/html;charset=utf-8`),{mode:`downloaded`}}export{s as i,r as n,i as r,a as t};