'use strict';
// Pede ao portal Background (xdg-desktop-portal) para iniciar o app com a sessão.
// Dentro do Flatpak o app não pode escrever em ~/.config/autostart: quem cria o
// arquivo é o portal, que também pode perguntar ao usuário se ele permite.
// Documentação: https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Background.html

const crypto = require('node:crypto');

const PORTAL = 'org.freedesktop.portal.Desktop';
const PORTAL_PATH = '/org/freedesktop/portal/desktop';
const REQUEST_IFACE = 'org.freedesktop.portal.Request';
const SIGNAL = 4; // tipo de mensagem D-Bus "signal"
const TIMEOUT = 2 * 60 * 1000; // o portal pode estar esperando o usuário responder

// O portal responde por um sinal "Response" no objeto da requisição, cujo caminho
// é formado pelo nome único da conexão e pelo handle_token que enviamos.
function requestPath(uniqueName, token) {
  const sender = uniqueName.replace(/^:/, '').replace(/\./g, '_');
  return `${PORTAL_PATH}/request/${sender}/${token}`;
}

// Os resultados chegam como a{sv}; cada variante vem como [assinatura, [valor]].
function readResult(results, key) {
  const entry = (results || []).find((r) => r[0] === key);
  return entry ? entry[1]?.[1]?.[0] : undefined;
}

/**
 * Liga ou desliga o início com a sessão.
 * Resolve com `true`/`false` (o que o portal registrou) e rejeita se o portal
 * não estiver disponível ou se o usuário negar.
 */
function requestAutostart({ enable, commandline, reason }) {
  return new Promise((resolve, reject) => {
    let bus;
    try {
      bus = require('@homebridge/dbus-native').sessionBus();
    } catch (err) {
      reject(err);
      return;
    }

    const token = `zapwin${crypto.randomBytes(6).toString('hex')}`;
    let expected = null;
    let timer = null;

    const finish = (err, value) => {
      clearTimeout(timer);
      try { bus.connection.end(); } catch { /* conexão já fechada */ }
      if (err) reject(err);
      else resolve(value);
    };

    bus.connection.on('error', (err) => finish(err));
    bus.connection.on('message', (msg) => {
      if (msg.type !== SIGNAL || msg.interface !== REQUEST_IFACE || msg.member !== 'Response') return;
      if (!expected || msg.path !== expected) return;
      const [code, results] = msg.body || [];
      if (code === 0) finish(null, readResult(results, 'autostart') === true);
      else if (code === 1) finish(new Error('Permissão negada pelo usuário.'));
      else finish(new Error('O portal cancelou o pedido.'));
    });

    const match = `type='signal',interface='${REQUEST_IFACE}',member='Response'`;
    // As respostas chegam em ordem, então quando o AddMatch responde o Hello já
    // respondeu também e bus.name (o nome único da conexão) está preenchido.
    bus.addMatch(match, (err) => {
      if (err) return finish(err);
      if (!bus.name) return finish(new Error('Não foi possível conectar ao D-Bus.'));
      expected = requestPath(bus.name, token);
      timer = setTimeout(() => finish(new Error('O portal não respondeu.')), TIMEOUT);

      bus.invoke({
        destination: PORTAL,
        path: PORTAL_PATH,
        interface: 'org.freedesktop.portal.Background',
        member: 'RequestBackground',
        signature: 'sa{sv}',
        body: ['', [
          ['handle_token', ['s', token]],
          ['reason', ['s', reason]],
          ['autostart', ['b', !!enable]],
          ['commandline', ['as', commandline]],
        ]],
      }, (callErr, handle) => {
        if (callErr) return finish(new Error(`Portal Background indisponível: ${callErr.message || callErr}`));
        // Portais antigos devolvem outro caminho; nesse caso vale o que ele informou.
        if (handle && handle !== expected) expected = handle;
      });
    });
  });
}

module.exports = { requestAutostart, requestPath, readResult };
