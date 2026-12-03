using System.Globalization;

namespace PyroLens.Core.Summaries;

public enum SummaryKind
{
    /// <summary>A Monday–Sunday week in Greek time, written by the server once the week is over.</summary>
    Weekly,

    /// <summary>The 7 days up to the moment an admin asked for it.</summary>
    OnDemand,
}

/// <summary>The time a summary covers: <see cref="Start"/> inclusive, <see cref="End"/> exclusive.</summary>
public sealed record SummaryPeriod(DateTimeOffset Start, DateTimeOffset End)
{
    public DateOnly FirstDay => AthensTime.Day(Start);

    public DateOnly LastDay => AthensTime.Day(End.AddTicks(-1));

    /// <summary>The same length of time just before, to compare with.</summary>
    public SummaryPeriod Before => new(Start - (End - Start), Start);

    /// <summary>"24–30 November 2026", "28 November – 4 December 2026".</summary>
    public string Label
    {
        get
        {
            var (first, last) = (FirstDay, LastDay);
            var full = (DateOnly d) => d.ToString("d MMMM yyyy", CultureInfo.InvariantCulture);
            if (first == last)
            {
                return full(first);
            }

            if (first.Year != last.Year)
            {
                return $"{full(first)} – {full(last)}";
            }

            return first.Month != last.Month
                ? $"{first.ToString("d MMMM", CultureInfo.InvariantCulture)} – {full(last)}"
                : $"{first.Day}–{full(last)}";
        }
    }
}

/// <summary>Greek time (EET/EEST): weeks start on Monday at midnight in Athens, whatever the server's clock says.</summary>
public static class AthensTime
{
    public static TimeZoneInfo Zone { get; } = FindZone();

    public static DateTimeOffset ToLocal(DateTimeOffset t) => TimeZoneInfo.ConvertTime(t, Zone);

    public static DateOnly Day(DateTimeOffset t) => DateOnly.FromDateTime(ToLocal(t).DateTime);

    /// <summary>Midnight at the start of <paramref name="day"/> in Athens, in UTC. Clocks change at 03:00/04:00, so midnight always exists.</summary>
    public static DateTimeOffset Midnight(DateOnly day)
    {
        var local = day.ToDateTime(TimeOnly.MinValue);
        return new DateTimeOffset(local, Zone.GetUtcOffset(local)).ToUniversalTime();
    }

    /// <summary>"Thu 27 Nov 14:05", Athens time.</summary>
    public static string Format(DateTimeOffset t) => ToLocal(t).ToString("ddd d MMM HH:mm", CultureInfo.InvariantCulture);

    /// <summary>The last Monday–Sunday week that has ended by <paramref name="now"/>.</summary>
    public static SummaryPeriod LastCompleteWeek(DateTimeOffset now)
    {
        var today = Day(now);
        var sinceMonday = ((int)today.DayOfWeek + 6) % 7;
        var thisMonday = today.AddDays(-sinceMonday);
        return new SummaryPeriod(Midnight(thisMonday.AddDays(-7)), Midnight(thisMonday));
    }

    /// <summary>The 7 days up to <paramref name="now"/>.</summary>
    public static SummaryPeriod LastSevenDays(DateTimeOffset now) => new(now.AddDays(-7), now);

    private static TimeZoneInfo FindZone()
    {
        // IANA name on Linux (the container) and on Windows with ICU; the Windows name as a fallback.
        foreach (var id in new[] { "Europe/Athens", "GTB Standard Time" })
        {
            if (TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone))
            {
                return zone;
            }
        }

        throw new InvalidOperationException("The Europe/Athens time zone is not installed (on Linux, install the tzdata package).");
    }
}
