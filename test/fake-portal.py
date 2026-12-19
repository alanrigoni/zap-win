#!/usr/bin/env python3
"""Portal Background falso para testar src/portal.js no CI.

Responde a RequestBackground como o xdg-desktop-portal: devolve o caminho da
requisição e emite o sinal Response nesse caminho. Grava o pedido recebido em
FAKE_PORTAL_LOG (JSON) para o teste conferir. Com FAKE_PORTAL_DENY=1 responde
como se o usuário tivesse negado.
"""
import json
import os

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

BUS_NAME = 'org.freedesktop.portal.Desktop'
PATH = '/org/freedesktop/portal/desktop'


class Request(dbus.service.Object):
    @dbus.service.signal('org.freedesktop.portal.Request', signature='ua{sv}')
    def Response(self, code, results):
        pass


class Background(dbus.service.Object):
    @dbus.service.method('org.freedesktop.portal.Background', in_signature='sa{sv}',
                         out_signature='o', sender_keyword='sender')
    def RequestBackground(self, parent_window, options, sender=None):
        token = str(options['handle_token'])
        handle = '%s/request/%s/%s' % (PATH, sender[1:].replace('.', '_'), token)
        with open(os.environ['FAKE_PORTAL_LOG'], 'w') as f:
            json.dump({
                'parent_window': str(parent_window),
                'reason': str(options.get('reason', '')),
                'autostart': bool(options.get('autostart', False)),
                'commandline': [str(a) for a in options.get('commandline', [])],
            }, f)
        request = Request(self.connection, handle)
        denied = os.environ.get('FAKE_PORTAL_DENY') == '1'

        def respond():
            if denied:
                request.Response(dbus.UInt32(1), dbus.Dictionary({}, signature='sv'))
            else:
                request.Response(dbus.UInt32(0), dbus.Dictionary({
                    'background': dbus.Boolean(True),
                    'autostart': dbus.Boolean(bool(options.get('autostart', False))),
                }, signature='sv'))
            return False

        # O sinal sai depois da resposta ao método, como no portal de verdade.
        GLib.timeout_add(50, respond)
        return dbus.ObjectPath(handle)


DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
name = dbus.service.BusName(BUS_NAME, bus)
Background(bus, PATH)
print('fake portal pronto', flush=True)
GLib.MainLoop().run()
