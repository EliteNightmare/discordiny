#!/usr/bin/env python3
"""Discordiny's new, website-first Discord bot. No direct economy access."""

from __future__ import annotations

import logging
import pathlib
import re

import discord
from discord import app_commands

from tracker import load_config, read_host_health

BASE = pathlib.Path(__file__).resolve().parent
HEALTH_FILE = BASE/".tracker-health.json"
LOG = logging.getLogger("discordiny-bot")


class DiscordinyClient(discord.Client):
    def __init__(self, *, guild_id: int | None, sync_global: bool):
        # Slash commands do not need message content, members, presence or voice
        # tracking. Discordiny gameplay continues to live on the website.
        intents=discord.Intents.none()
        intents.guilds=True
        super().__init__(intents=intents, allowed_mentions=discord.AllowedMentions.none())
        self.tree = app_commands.CommandTree(self)
        self.guild_id = guild_id
        self.sync_global = sync_global
        self.tree.command(name="discordiny",description="Open the Discordiny website and Beta Director")(self.open_website)
        self.tree.command(name="tracker",description="Check the Beta Destiny 2 collector connection")(self.tracker_status)

    async def setup_hook(self):
        # Never let command registration failure take down the gateway or collector.
        if self.sync_global:
            try:
                synced = await self.tree.sync()
                LOG.info("Synced %s global commands", len(synced))
            except discord.HTTPException as error:
                if error.code == 50240:
                    # An Activity Entry Point cannot be removed by bulk overwrite.
                    # Upsert only our two chat-input commands; preserve the Entry
                    # Point and any other existing commands.
                    try:
                        for command in self.tree.get_commands():
                            await self.http.upsert_global_command(
                                self.application_id, payload=command.to_dict(self.tree)
                            )
                        LOG.info("Synced Discordiny slash commands without changing the Entry Point")
                    except discord.HTTPException as fallback_error:
                        LOG.warning("Individual command sync failed (Discord code %s); continuing online", fallback_error.code)
                    except (AttributeError, TypeError) as fallback_error:
                        LOG.warning("Individual command sync unavailable (%s); continuing online", type(fallback_error).__name__)
                else:
                    LOG.warning("Global command sync failed (Discord code %s); continuing online", error.code)
        if self.guild_id is not None:
            try:
                guild = discord.Object(id=self.guild_id)
                self.tree.copy_global_to(guild=guild)
                synced = await self.tree.sync(guild=guild)
                LOG.info("Synced %s test-server commands", len(synced))
            except discord.HTTPException as error:
                LOG.warning("Test-server command sync failed (Discord code %s); continuing online", error.code)

    async def on_ready(self):
        LOG.info("Discord gateway connected as %s", self.user)
        await self.change_presence(activity=discord.Game(name="Discordiny • Director"))

    async def open_website(self, interaction: discord.Interaction):
        embed = discord.Embed(title="Discordiny",description="Play, collect loot and manage your Guardian on the website.",colour=0x7897AB)
        view = discord.ui.View(timeout=None)
        view.add_item(discord.ui.Button(label="Discordiny",url="https://discordiny.com",style=discord.ButtonStyle.link))
        view.add_item(discord.ui.Button(label="Beta Director",url="https://beta.discordiny.com/activities",style=discord.ButtonStyle.link))
        await interaction.response.send_message(embed=embed,view=view,ephemeral=True)

    async def tracker_status(self, interaction: discord.Interaction):
        last = read_host_health(HEALTH_FILE)
        if last is None:
            embed = discord.Embed(title="Beta tracker · No recent contact",
                description="The hosted collector has not acknowledged a heartbeat in the last five minutes. New activity credit may be delayed.",colour=0xD5A34D)
        else:
            embed = discord.Embed(title="Beta tracker · Connected",
                description=f"Last acknowledged heartbeat: <t:{int(last)}:R>. Bungie verification and rewards may still be delayed.",colour=0x56B99A)
        embed.set_footer(text="Activity rules and payouts remain controlled by the Beta website.")
        await interaction.response.send_message(embed=embed,ephemeral=True)


def main():
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        config = load_config(BASE/"bot.env")
        token = config.get("DISCORD_BOT_TOKEN","").strip()
        if not token:
            LOG.error("Set the Discord bot token in private bot.env or DISCORD_BOT_TOKEN")
            return 1
        guild = config.get("DISCORD_TEST_GUILD_ID","").strip()
        if guild and (not re.fullmatch(r"[1-9]\d{0,19}",guild) or int(guild)>=2**64):
            LOG.error("DISCORD_TEST_GUILD_ID must be a valid numeric Discord server ID")
            return 1
        sync = config.get("DISCORD_SYNC_GLOBAL","1")
        if sync not in ("0","1") or (sync=="0" and not guild):
            LOG.error("Enable global sync or specify a test guild for guild-only sync")
            return 1
        client=DiscordinyClient(guild_id=int(guild) if guild else None,sync_global=sync=="1")
        client.run(token,log_handler=None)
        return 0
    except discord.LoginFailure:
        LOG.error("Discord bot login failed; check the private bot token")
        return 1
    except (OSError,ValueError):
        # Do not log config contents, credentials or arbitrary exception bodies.
        LOG.error("Discord bot startup configuration unavailable or invalid")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
