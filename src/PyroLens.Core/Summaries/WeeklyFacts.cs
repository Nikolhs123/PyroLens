using PyroLens.Core.Forecasting;
using PyroLens.Core.Incidents;

namespace PyroLens.Core.Summaries;

/// <summary>
/// The numbers a summary is written from. SQL counts them; the language model only puts them into words, so every
/// figure in a summary can be checked against these. Only counts, places and statuses: no names of dispatchers and no
/// free text from the public, so nothing personal leaves the server and nothing in it can give the model instructions.
/// </summary>
/// <param name="Period">"24–30 November 2026".</param>
/// <param name="From">Start of the period, Athens time: "Mon 24 Nov 00:00".</param>
/// <param name="To">End of the period (not included), Athens time.</param>
/// <param name="WrittenAt">When the facts were counted; <see cref="FireCounts.OnBoardNow"/> and <see cref="TopFire.FlagsNow"/> describe this moment.</param>
public sealed record WeeklyFacts(
    string Period,
    string From,
    string To,
    string WrittenAt,
    FireCounts Fires,
    DangerFacts Danger,
    ResponseFacts Response,
    ReportFacts Reports,
    IReadOnlyList<TopFire> TopFires)
{
    /// <summary>Nothing happened: no fire, no report, nothing sent. Such a week needs no model.</summary>
    public bool IsQuiet() => Fires.Seen == 0 && Reports.Received == 0 && Response.UnitsSent == 0 && Response.AirspaceReservations == 0;
}

/// <param name="Seen">Fires with satellite pixels in the period.</param>
/// <param name="New">Fires first seen in the period.</param>
/// <param name="NewPeriodBefore">Fires first seen in the same length of time just before, to compare with.</param>
/// <param name="Pixels">Satellite pixels grouped into fires.</param>
/// <param name="IndustrialPixels">Pixels at known industrial heat sources, left out of the fires.</param>
/// <param name="Confirmed">Fires a dispatcher confirmed in the period.</param>
/// <param name="Contained">Fires marked contained in the period.</param>
/// <param name="Closed">Fires closed in the period, false alarms included.</param>
/// <param name="FalseAlarms">Fires closed straight from "detected": not a real fire.</param>
/// <param name="OnBoardNow">Fires on the board when the facts were counted: not closed, and seen in the last 48 hours or being worked on.</param>
public sealed record FireCounts(
    int Seen,
    int New,
    int NewPeriodBefore,
    int Pixels,
    int IndustrialPixels,
    int Confirmed,
    int Contained,
    int Closed,
    int FalseAlarms,
    int OnBoardNow);

/// <param name="Highest">Highest forecast danger for any fire in the period, in words ("very high"), or null without forecasts.</param>
/// <param name="FiresVeryHighOrWorse">Fires with a forecast of very high danger or worse in the period.</param>
public sealed record DangerFacts(string? Highest, int FiresVeryHighOrWorse);

/// <param name="UnitsSent">Times a unit was sent to a fire.</param>
/// <param name="UnitsSentByKind">The same, by kind of unit: "aircraft" → 2.</param>
/// <param name="FiresWithUnits">Fires that had at least one unit sent.</param>
/// <param name="AirspaceReservations">Times airspace was reserved over a fire, cancelled ones included.</param>
public sealed record ResponseFacts(int UnitsSent, IReadOnlyDictionary<string, int> UnitsSentByKind, int FiresWithUnits, int AirspaceReservations);

/// <param name="Received">Reports from the public in the period.</param>
/// <param name="Dismissed">Of those, dismissed by a dispatcher (not a fire, a duplicate, nonsense).</param>
/// <param name="StillNew">Of those, not looked at yet.</param>
public sealed record ReportFacts(int Received, int Smoke, int Flames, int Other, int Dismissed, int StillNew);

/// <summary>One of the period's biggest fires.</summary>
/// <param name="Id">The fire's number on the board.</param>
/// <param name="Place">"9 km southwest of Feres".</param>
/// <param name="Status">Its status now: detected, confirmed, active, contained or closed.</param>
/// <param name="FirstSeen">Athens time.</param>
/// <param name="LastSeen">Athens time.</param>
/// <param name="PixelsInPeriod">Its satellite pixels in the period.</param>
/// <param name="MaxFrpMw">Strongest heat measured by a satellite, megawatts.</param>
/// <param name="PeakDanger">Highest forecast danger in the period, in words.</param>
/// <param name="UnitsSent">Times a unit was sent to it in the period.</param>
/// <param name="ReportsNearby">Reports from the public within 3 km in the period.</param>
/// <param name="FlagsNow">Why it needs attention now, in words. Empty when it does not.</param>
public sealed record TopFire(
    long Id,
    string Place,
    string Status,
    string FirstSeen,
    string LastSeen,
    int PixelsInPeriod,
    double? MaxFrpMw,
    string? PeakDanger,
    int UnitsSent,
    int ReportsNearby,
    IReadOnlyList<string> FlagsNow);

/// <summary>Words for the facts, so the model reads what a dispatcher would see on the board.</summary>
public static class FactWords
{
    public static string Danger(FireDangerRating rating) => rating switch
    {
        FireDangerRating.LowModerate => "low to moderate",
        FireDangerRating.High => "high",
        FireDangerRating.VeryHigh => "very high",
        FireDangerRating.Severe => "severe",
        FireDangerRating.Extreme => "extreme",
        FireDangerRating.Catastrophic => "catastrophic",
        _ => throw new ArgumentOutOfRangeException(nameof(rating), rating, null),
    };

    public static string Status(IncidentStatus status) => status.ToString().ToLowerInvariant();

    /// <summary>"urgent: no unit on it", "spreading: 5 new pixels in 6 h", …</summary>
    public static string Flag(Attention a) => a.Rule switch
    {
        AttentionRule.NoUnits => "urgent: no unit on it",
        AttentionRule.Spreading => $"spreading: {a.Pixels} new pixels in {a.WithinHours} h",
        AttentionRule.BurningAgain => $"urgent: burning again after it was contained ({a.Pixels} new pixels)",
        AttentionRule.Danger when a.From is { } from && a.To is { } to => $"forecast danger rose from {Danger(from)} to {Danger(to)}",
        AttentionRule.Danger when a.To is { } to => $"forecast danger {Danger(to)}",
        AttentionRule.Reported => $"{a.Reports} reports from the public in {a.WithinHours} h",
        _ => a.Rule.ToString(),
    };
}
