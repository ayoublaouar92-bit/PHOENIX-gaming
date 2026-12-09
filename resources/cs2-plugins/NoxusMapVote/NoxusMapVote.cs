using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;

namespace NoxusMapVote;

public class NoxusMapVotePlugin : BasePlugin
{
    public override string ModuleName => "Noxus Map Vote";
    public override string ModuleVersion => "1.0.0";
    public override string ModuleAuthor => "Noxus Arena";
    public override string ModuleDescription => "Applies the voted CS2 map automatically once at least 6 players vote.";

    private const int MinVotesToApply = 6;
    private static readonly string[] DefaultMaps =
    [
        "de_dust2",
        "de_mirage",
        "de_inferno",
        "de_nuke",
        "de_ancient",
        "de_anubis",
        "de_vertigo",
        "de_overpass",
        "de_train",
    ];

    private readonly Dictionary<ulong, int> _playerVotes = new();
    private bool _mapChangeScheduled;
    private string[] _mapGroupMaps = DefaultMaps;

    public override void Load(bool hotReload)
    {
        RegisterListener<Listeners.OnMapStart>(OnMapStart);
        AddCommandListener("endmatch_votenextmap", OnEndMatchVoteNextMap, HookMode.Post);
        LoadMapGroupMaps();
    }

    private void OnMapStart(string mapName)
    {
        _playerVotes.Clear();
        _mapChangeScheduled = false;
        LoadMapGroupMaps();
    }

    private void LoadMapGroupMaps()
    {
        try
        {
            var gameModesPath = Path.Combine(Server.GameDirectory, "csgo", "gamemodes_server.txt");
            if (!File.Exists(gameModesPath))
            {
                _mapGroupMaps = DefaultMaps;
                return;
            }

            var content = File.ReadAllText(gameModesPath);
            var mgMatch = Regex.Match(
                content,
                @"""mg_noxus""\s*\{[\s\S]*?""maps""\s*\{([\s\S]*?)\}",
                RegexOptions.IgnoreCase);

            if (!mgMatch.Success)
            {
                _mapGroupMaps = DefaultMaps;
                return;
            }

            var maps = new List<string>();
            foreach (Match m in Regex.Matches(mgMatch.Groups[1].Value, @"""([A-Za-z0-9_-]+)""\s*"""""))
            {
                var name = m.Groups[1].Value.Trim();
                if (!string.IsNullOrEmpty(name))
                    maps.Add(name);
            }

            _mapGroupMaps = maps.Count > 0 ? maps.ToArray() : DefaultMaps;
        }
        catch
        {
            _mapGroupMaps = DefaultMaps;
        }
    }

    private HookResult OnEndMatchVoteNextMap(CCSPlayerController? player, CommandInfo info)
    {
        if (player == null || !player.IsValid || player.IsBot || player.IsHLTV)
            return HookResult.Continue;

        if (_mapChangeScheduled)
            return HookResult.Continue;

        if (info.ArgCount < 2 || !int.TryParse(info.GetArg(1), out int voteArg))
            return HookResult.Continue;

        _playerVotes[player.SteamID] = voteArg;
        int totalVotes = _playerVotes.Count;

        Server.PrintToChatAll($" \x04[Noxus]\x01 Map votes: \x06{totalVotes}/{MinVotesToApply}");

        if (totalVotes >= MinVotesToApply)
        {
            _mapChangeScheduled = true;
            AddTimer(1.5f, ApplyWinningMap);
        }

        return HookResult.Continue;
    }

    private void ApplyWinningMap()
    {
        string? winningMap = ResolveWinningMap();
        if (string.IsNullOrEmpty(winningMap))
        {
            _mapChangeScheduled = false;
            return;
        }

        Server.PrintToChatAll($" \x04[Noxus]\x01 {MinVotesToApply}+ players voted! Changing map to \x06{winningMap}\x01...");
        AddTimer(2.0f, () =>
        {
            Server.ExecuteCommand($"changelevel {winningMap}");
        });
    }

    private string? ResolveWinningMap()
    {
        var gameRules = Utilities
            .FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules")
            .FirstOrDefault()?.GameRules;

        if (gameRules != null)
        {
            int winnerIdx = gameRules.EndMatchMapVoteWinner;
            if (winnerIdx >= 0 && winnerIdx < _mapGroupMaps.Length)
                return _mapGroupMaps[winnerIdx];
        }

        if (_playerVotes.Count == 0)
            return null;

        int topVoteArg = _playerVotes.Values
            .GroupBy(v => v)
            .OrderByDescending(g => g.Count())
            .First()
            .Key;

        if (gameRules != null && topVoteArg >= 0 && topVoteArg < gameRules.EndMatchMapGroupVoteOptions.Length)
        {
            int mappedIdx = gameRules.EndMatchMapGroupVoteOptions[topVoteArg];
            if (mappedIdx >= 0 && mappedIdx < _mapGroupMaps.Length)
                return _mapGroupMaps[mappedIdx];
        }

        if (topVoteArg >= 0 && topVoteArg < _mapGroupMaps.Length)
            return _mapGroupMaps[topVoteArg];

        return null;
    }
}
