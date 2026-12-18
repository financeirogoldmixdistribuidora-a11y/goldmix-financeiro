import { sb } from "./app.js?v=20261218163135";

/* Botão "Atualizar agora": pede ao servidor de sincronização que busque de novo no Volpe só o que a página usa.
   O site não fala com o Volpe: grava um pedido (rpc pedir_atualizacao); o servidor confere os pedidos a cada volta
   (≈1 min), roda só aquela parte e marca como feito. Pedido repetido nos últimos minutos reaproveita o anterior. */

// o que cada página pede (a mesma chave é tratada no servidor, em sincronizar.py → ATUALIZAR)
export const ALVOS = {
  pagamentos: ["titulos", "pagos"],
  contas: ["titulos", "pagos"],
  fluxo: ["titulos", "pagos", "vendas"],
  endiv: ["titulos", "pagos"],
  fechamento: ["pagos", "vendas"],
  dre: ["pagos", "dre"],
  fiscal_apuracao: ["fiscal_apuracao"],
  atendimento: ["lab"],
  cobranca: ["lab"],
  receber: ["receber"], conciliacao: ["conciliacao"], projetos: ["titulos", "pagos"], atividades: ["atividades"],
};

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export function colocarBotao(rotaAtual, main, recarregar) {
  const alvos = ALVOS[rotaAtual]; if (!alvos) return;
  let tent = 0;
  const por = () => {
    if (!main.isConnected) return;
    const top = main.querySelector(".hero .top");
    if (!top) { if (++tent < 40) setTimeout(por, 100); return; }
    if (top.querySelector(".btnAtualizar")) return;
    const alvo = top.querySelector(".filters") || top;
    const box = document.createElement("div");
    box.className = "btnAtualizar"; box.style.cssText = "display:flex;flex-direction:column;align-items:flex-end;justify-content:flex-end;gap:4px;align-self:flex-end";
    box.innerHTML = `<button type="button" title="Busca de novo no Volpe os dados desta página (leva até 1 minuto)">↻ Atualizar agora</button><span class="mute" style="font-size:12px;max-width:260px;text-align:right"></span>`;
    alvo.appendChild(box);
    const btn = box.querySelector("button"), msg = box.querySelector("span");
    btn.onclick = async () => {
      btn.disabled = true; msg.textContent = "Pedindo ao servidor…";
      try {
        const { data, error } = await sb.rpc("pedir_atualizacao", { p_alvos: alvos });
        if (error) throw error;
        const ids = (data || []).map((d) => d.id);
        if ((data || []).every((d) => d.status === "feito")) { msg.textContent = "Já estava atualizado há poucos minutos."; await espera(800); return recarregar(); }
        const ini = Date.now();
        while (Date.now() - ini < 240000) {
          await espera(3000);
          if (!main.isConnected) return;
          const { data: st } = await sb.from("atualizar_pedidos").select("id,status,mensagem").in("id", ids);
          const pend = (st || []).filter((s) => s.status === "pendente" || s.status === "rodando");
          const erro = (st || []).find((s) => s.status === "erro");
          if (erro) { msg.textContent = "O servidor não conseguiu atualizar: " + (erro.mensagem || "erro"); btn.disabled = false; return; }
          if (!pend.length) { msg.textContent = "Atualizado."; await espera(500); return recarregar(); }
          msg.textContent = (pend.some((s) => s.status === "rodando") ? "Buscando no Volpe…" : "Na fila do servidor…") + ` ${Math.round((Date.now() - ini) / 1000)} s`;
        }
        msg.textContent = "O servidor não respondeu. Ele pode estar desligado ou sem internet."; btn.disabled = false;
      } catch (e) { msg.textContent = e.message || String(e); btn.disabled = false; }
    };
  };
  por();
}
