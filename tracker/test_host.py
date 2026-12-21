import importlib.util
import json
import os
import pathlib
import tempfile
import unittest
from unittest.mock import patch

from main import Service, child_env, clear_health, services, stop_services
from tracker import read_host_health, write_host_health


class FakeProcess:
    def __init__(self):
        self.code = None
        self.terminated = False
        self.killed = False

    def poll(self):
        return self.code

    def terminate(self):
        self.terminated = True
        self.code = 0

    def wait(self, timeout=None):
        return self.code

    def kill(self):
        self.killed = True
        self.code = -9


class HostTests(unittest.TestCase):
    def test_tracker_and_bot_restart_independently(self):
        a,b = Service("tracker",["scanner"],{}),Service("bot",["bot"],{})
        spawned = []
        def spawn(*_,**__):
            process = FakeProcess()
            spawned.append(process)
            return process
        a.tick(0,spawn);b.tick(0,spawn)
        old_tracker,old_bot = a.process,b.process
        old_bot.code = 1
        b.tick(1,spawn)
        a.tick(1,spawn)
        self.assertIs(a.process,old_tracker)
        self.assertIsNone(b.process)
        b.tick(5,spawn)
        self.assertIsNone(b.process)
        b.tick(6,spawn)
        self.assertIsNot(b.process,old_bot)
        self.assertIs(a.process,old_tracker)
        self.assertEqual(len(spawned),3)
        new_bot=b.process
        stop_services([a,b])
        self.assertTrue(old_tracker.terminated)
        self.assertTrue(new_bot.terminated)
        self.assertIsNone(a.process)
        self.assertIsNone(b.process)

    def test_rapid_crashes_back_off_and_stable_run_resets_delay(self):
        service=Service("tracker",["scanner"],{})
        def spawn(*_,**__): return FakeProcess()
        service.tick(0,spawn)
        service.process.code=1;service.tick(1,spawn)
        self.assertEqual(service.next_start,6)
        service.tick(6,spawn)
        service.process.code=1;service.tick(7,spawn)
        self.assertEqual(service.next_start,17)
        service.tick(17,spawn)
        service.process.code=1;service.tick(140,spawn)
        self.assertEqual(service.next_start,145)
        self.assertEqual(service.failures,1)

    def test_spawn_error_does_not_break_other_service(self):
        broken=Service("bot",["bot"],{})
        running=Service("tracker",["tracker"],{})
        def fail(*_,**__): raise OSError("private startup data")
        broken.tick(0,fail)
        running.tick(0,lambda *_ ,**__: FakeProcess())
        self.assertIsNone(broken.process)
        self.assertIsNotNone(running.process)
        self.assertEqual(broken.next_start,5)

    def test_child_environments_are_separate(self):
        with patch.dict(os.environ, {"DISCORD_BOT_TOKEN":"private-bot","BUNGIE_API_KEY":"private-bungie","DISCORDINY_TRACKER_TOKEN":"private-tracker"}):
            self.assertNotIn("DISCORD_BOT_TOKEN",child_env("tracker"))
            self.assertNotIn("BUNGIE_API_KEY",child_env("bot"))
            self.assertNotIn("DISCORDINY_TRACKER_TOKEN",child_env("bot"))
            a,b=services()
            self.assertIn("tracker.py",a.command[-3])
            self.assertEqual(a.command[-2],"--health-file")
            self.assertTrue(b.command[-1].endswith("discord_bot.py"))

    def test_local_heartbeat_file_has_no_secrets_and_expires(self):
        with tempfile.TemporaryDirectory() as directory:
            path=pathlib.Path(directory)/"health.json"
            self.assertIsNone(read_host_health(path,now=1000))
            write_host_health(path,now=1000)
            self.assertEqual(json.loads(path.read_text()),{"last_contact":1000})
            self.assertEqual(read_host_health(path,now=1299),1000)
            self.assertIsNone(read_host_health(path,now=1300))
            self.assertIsNone(read_host_health(path,now=999))
            path.write_text("invalid json")
            self.assertIsNone(read_host_health(path,now=1000))
            clear_health(path)
            self.assertFalse(path.exists())

    def test_stopped_or_crashed_tracker_clears_its_status(self):
        with tempfile.TemporaryDirectory() as directory:
            path=pathlib.Path(directory)/"health.json"
            service=Service("tracker",["scanner"],{},health_file=path)
            write_host_health(path,now=1000)
            service.tick(0,lambda *_ ,**__: FakeProcess())
            self.assertFalse(path.exists())
            write_host_health(path,now=1000)
            service.process.code=1
            service.tick(1,lambda *_ ,**__: FakeProcess())
            self.assertFalse(path.exists())

    def test_entry_point_conflict_uses_individual_upserts_without_stopping_bot(self):
        import asyncio
        import sys
        import types
        from unittest.mock import AsyncMock, Mock

        class HTTPException(Exception):
            def __init__(self,code):
                self.code=code

        fake_discord=types.SimpleNamespace(Client=object,HTTPException=HTTPException,
            app_commands=types.SimpleNamespace(),Object=lambda id:id)
        spec=importlib.util.spec_from_file_location("discord_bot_test",pathlib.Path(__file__).with_name("discord_bot.py"))
        module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{"discord":fake_discord}):
            spec.loader.exec_module(module)
            commands=[Mock(),Mock()]
            for command,name in zip(commands,["discordiny","tracker"]):
                command.to_dict.return_value={"name":name}
            tree=types.SimpleNamespace(sync=AsyncMock(side_effect=[HTTPException(50240),commands]),
                get_commands=Mock(return_value=commands),copy_global_to=Mock())
            http=types.SimpleNamespace(upsert_global_command=AsyncMock())
            client=types.SimpleNamespace(sync_global=True,guild_id=1234,application_id=99,tree=tree,http=http)
            asyncio.run(module.DiscordinyClient.setup_hook(client))
            self.assertEqual(http.upsert_global_command.await_count,2)
            self.assertEqual(http.upsert_global_command.await_args_list[0].kwargs["payload"],{"name":"discordiny"})
            tree.copy_global_to.assert_called_once_with(guild=1234)
            self.assertEqual(tree.sync.await_count,2)

    @unittest.skipUnless(importlib.util.find_spec("discord"),"discord.py is not installed")
    def test_discord_commands_register_without_privileged_intents(self):
        from discord_bot import DiscordinyClient
        client=DiscordinyClient(guild_id=1234,sync_global=False)
        self.assertEqual({command.name for command in client.tree.get_commands()},{"discordiny","tracker"})
        self.assertFalse(client.intents.members)
        self.assertFalse(client.intents.message_content)
        self.assertFalse(client.intents.presences)


if __name__ == "__main__":
    unittest.main()
