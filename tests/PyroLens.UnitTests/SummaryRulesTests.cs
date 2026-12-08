using System.Text.Json;
using PyroLens.Core.Forecasting;
using PyroLens.Core.Incidents;
using PyroLens.Core.Places;
using PyroLens.Core.Summaries;

namespace PyroLens.UnitTests;

public sealed class SummaryRulesTests
{
    private static readonly long[] FireIds = [38, 18];

    private static string Answer(
        string headline = "Four fires, one fought near Feres.",
        string fires = """[{"fireId": 38, "summary": "The biggest fire."}]""",
        string watch = """["Fire #38 is still active."]""",
        string dataNote = "null",
        string extra = "") => $$"""
        {
          "headline": {{JsonSerializer.Serialize(headline)}},
          "overview": "Four fires were seen.",
          "fires": {{fires}},
          "response": "Three units were sent.",
          "watch": {{watch}},
          "dataNote": {{dataNote}}{{extra}}
        }
        """;

    [Fact]
    public void A_good_answer_is_read_and_trimmed()
    {
        var check = SummaryRules.Check(Answer(headline: "  Four fires.  ", dataNote: "\"  \""), FireIds);

        Assert.Empty(check.Problems);
        var summary = Assert.IsType<SummaryText>(check.Summary);
        Assert.Equal("Four fires", summary.Headline);
        Assert.Equal(new FireNote(38, "The biggest fire."), Assert.Single(summary.Fires));
        Assert.Equal(["Fire #38 is still active."], summary.Watch);
        Assert.Null(summary.DataNote);
    }

    [Theory]
    [InlineData("1‑8 December", "1-8 December")]
    [InlineData("non‑wildfire heat", "non-wildfire heat")]
    [InlineData("heat up to 11.5 MW", "heat up to 11.5 MW")]
    [InlineData("44 fires — most of them small — were seen.", "44 fires, most of them small, were seen.")]
    [InlineData("Quieter week—44 fires", "Quieter week, 44 fires")]
    [InlineData("Quieter week – 44 fires", "Quieter week, 44 fires")]
    [InlineData("3–9 August", "3–9 August")]
    [InlineData("  two  spaces  ", "two spaces")]
    public void Machine_typography_is_tidied(string text, string tidy)
    {
        Assert.Equal(tidy, SummaryRules.Tidy(text));
    }

    [Fact]
    public void Every_text_is_tidied_and_the_headline_loses_its_full_stop()
    {
        var check = SummaryRules.Check(
            Answer(
                headline: "Quieter week — 44 fires.",
                fires: """[{"fireId": 38, "summary": "Seen on 10 pixels, Thursday‑Friday."}]""",
                watch: """["Fire #38 — still open."]""",
                dataNote: "\"Some may be field burning.\""),
            FireIds);

        var summary = Assert.IsType<SummaryText>(check.Summary);
        Assert.Equal("Quieter week, 44 fires", summary.Headline);
        Assert.Equal("Seen on 10 pixels, Thursday-Friday.", Assert.Single(summary.Fires).Summary);
        Assert.Equal(["Fire #38, still open."], summary.Watch);
        Assert.Equal("Some may be field burning.", summary.DataNote);
    }

    [Fact]
    public void A_note_that_names_its_own_fire_or_officialese_is_a_style_problem()
    {
        TopFire[] fires = [Top(38, "9 km southwest of Feres"), Top(18, "near Athens")];
        var text = new SummaryText(
            "Two fires",
            "Two fires were seen.",
            [new FireNote(38, "The fire southwest of feres had 3 pixels."), new FireNote(18, "Seen on Monday (#18).")],
            "One unit was dispatched.",
            [],
            null);

        var problems = SummaryRules.StyleProblems(text, fires);

        Assert.Equal(3, problems.Count);
        Assert.Contains(
            "The note for fire 38 names its fire (\"9 km southwest of Feres\"). The page shows that just above the note, so start with what happened.",
            problems);
        Assert.Contains(problems, p => p.StartsWith("The note for fire 18 names its fire", StringComparison.Ordinal));
        Assert.Contains("Write \"sent\", not \"dispatched\".", problems);
    }

    [Fact]
    public void Plain_notes_and_fires_named_outside_the_notes_are_fine()
    {
        TopFire[] fires = [Top(38, "9 km southwest of Feres")];
        var text = new SummaryText(
            "The fire near Feres grew",
            "The fire 9 km southwest of Feres (#38) was the biggest.",
            [new FireNote(38, "The biggest this week, 10 pixels between Thursday and Saturday.")],
            "Two engines were sent.",
            ["Watch the fire 9 km southwest of Feres (#38)."],
            null);

        Assert.Empty(SummaryRules.StyleProblems(text, fires));
    }

    [Fact]
    public void A_fire_that_was_not_in_the_facts_is_refused_with_the_ids_to_use()
    {
        var check = SummaryRules.Check(Answer(fires: """[{"fireId": 999, "summary": "Made up."}]"""), FireIds);

        Assert.Null(check.Summary);
        Assert.Equal("fireId 999 is not in the facts; use only these ids: 38, 18.", Assert.Single(check.Problems));
    }

    [Fact]
    public void Without_top_fires_the_fires_list_must_be_empty()
    {
        var check = SummaryRules.Check(Answer(fires: """[{"fireId": 1, "summary": "x"}]"""), []);

        Assert.Contains("there are no top fires", Assert.Single(check.Problems));
    }

    [Theory]
    [InlineData("", "The answer was empty.")]
    [InlineData("not json", "The answer is not valid JSON.")]
    [InlineData("[1, 2]", "The answer must be one JSON object.")]
    public void Answers_that_are_not_an_object_are_refused(string answer, string problem)
    {
        Assert.Equal(problem, Assert.Single(SummaryRules.Check(answer, FireIds).Problems));
    }

    [Fact]
    public void Every_problem_is_listed_at_once()
    {
        var tooMany = "[" + string.Join(", ", Enumerable.Range(1, 4).Select(i => $"\"point {i}\"")) + "]";
        var check = SummaryRules.Check(
            Answer(
                headline: new string('x', SummaryRules.MaxHeadline + 1),
                fires: """[{"fireId": 38, "summary": "a"}, {"fireId": 38, "summary": "b"}]""",
                watch: tooMany,
                extra: """, "mood": "calm" """),
            FireIds);

        Assert.Null(check.Summary);
        Assert.Contains("\"mood\" is not one of the fields.", check.Problems);
        Assert.Contains($"\"headline\" has {SummaryRules.MaxHeadline + 1} characters; keep it under {SummaryRules.MaxHeadline}.", check.Problems);
        Assert.Contains("fireId 38 appears twice in \"fires\".", check.Problems);
        Assert.Contains($"\"watch\" has 4 points; at most {SummaryRules.MaxWatch}.", check.Problems);
    }

    [Fact]
    public void Missing_and_mistyped_fields_are_named()
    {
        var check = SummaryRules.Check("""{"headline": 5, "fires": {}, "watch": [""]}""", FireIds);

        Assert.Contains("\"headline\" must be a string.", check.Problems);
        Assert.Contains("\"overview\" must be a string.", check.Problems);
        Assert.Contains("\"fires\" must be an array.", check.Problems);
        Assert.Contains("Each point in \"watch\" must be a non-empty string.", check.Problems);
        Assert.Contains("\"dataNote\" is missing; use null when there is nothing to say.", check.Problems);
    }

    [Fact]
    public void The_schema_is_strict()
    {
        // Strict mode needs every property required and no others allowed, at every level.
        using var schema = JsonDocument.Parse(SummaryPrompt.Schema);
        var root = schema.RootElement;
        var properties = root.GetProperty("properties").EnumerateObject().Select(p => p.Name).ToList();
        var required = root.GetProperty("required").EnumerateArray().Select(r => r.GetString()!).ToList();
        Assert.Equal(properties, required);
        Assert.False(root.GetProperty("additionalProperties").GetBoolean());

        var fire = root.GetProperty("properties").GetProperty("fires").GetProperty("items");
        Assert.False(fire.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(2, fire.GetProperty("required").GetArrayLength());
    }

    [Fact]
    public void Problems_go_back_to_the_model_as_a_list()
    {
        var feedback = SummaryPrompt.Feedback(["One.", "Two."]);

        Assert.Equal("That answer could not be used:\n- One.\n- Two.\nWrite the whole JSON object again with these fixed.", feedback);
        Assert.StartsWith("That answer is right, but fix its wording:\n- One.", SummaryPrompt.Feedback(["One."], usable: true));
    }

    [Fact]
    public void A_quiet_week_mentions_left_out_industrial_heat_only_when_there_was_some()
    {
        var quiet = Facts(industrialPixels: 0);

        Assert.True(quiet.IsQuiet());
        Assert.Null(SummaryRules.Quiet(quiet).DataNote);
        Assert.Equal(
            "2 satellite pixels at known industrial heat sources were left out.",
            SummaryRules.Quiet(Facts(industrialPixels: 2)).DataNote);
        Assert.Equal("A quiet week: no fires and no reports", SummaryRules.Quiet(quiet).Headline);
    }

    [Fact]
    public void Flags_are_put_into_words()
    {
        Assert.Equal("urgent: no unit on it", FactWords.Flag(new Attention(AttentionRule.NoUnits, AttentionLevel.Urgent)));
        Assert.Equal("spreading: 5 new pixels in 6 h", FactWords.Flag(new Attention(AttentionRule.Spreading, AttentionLevel.Watch, Pixels: 5, WithinHours: 6)));
        Assert.Equal(
            "forecast danger rose from high to very high",
            FactWords.Flag(new Attention(AttentionRule.Danger, AttentionLevel.Urgent, From: FireDangerRating.High, To: FireDangerRating.VeryHigh)));
        Assert.Equal("forecast danger severe", FactWords.Flag(new Attention(AttentionRule.Danger, AttentionLevel.Urgent, To: FireDangerRating.Severe)));
    }

    private static TopFire Top(long id, string place) =>
        new(id, place, "detected", "Mon 7 Dec 13:21", "Mon 7 Dec 13:21", 1, 6.0, "low to moderate", 0, 0, []);

    private static WeeklyFacts Facts(int industrialPixels) => new(
        "3–9 August 2026", "Mon 3 Aug 00:00", "Mon 10 Aug 00:00", "Fri 14 Aug 09:00",
        new FireCounts(0, 0, 0, 0, industrialPixels, 0, 0, 0, 0, 0),
        new DangerFacts(null, 0),
        new ResponseFacts(0, new Dictionary<string, int>(), 0, 0),
        new ReportFacts(0, 0, 0, 0, 0, 0),
        []);
}

public sealed class SummaryPeriodTests
{
    [Fact]
    public void The_last_complete_week_runs_Monday_to_Monday_in_Greek_summer_time()
    {
        // Friday 14 August 2026, 09:00 in Athens (UTC+3).
        var week = AthensTime.LastCompleteWeek(new DateTimeOffset(2026, 8, 14, 6, 0, 0, TimeSpan.Zero));

        Assert.Equal(new DateTimeOffset(2026, 8, 2, 21, 0, 0, TimeSpan.Zero), week.Start);
        Assert.Equal(new DateTimeOffset(2026, 8, 9, 21, 0, 0, TimeSpan.Zero), week.End);
        Assert.Equal("3–9 August 2026", week.Label);
    }

    [Fact]
    public void Monday_just_after_midnight_in_Athens_is_already_the_new_week()
    {
        // Sunday 22:30 UTC in winter is Monday 00:30 in Athens (UTC+2).
        var week = AthensTime.LastCompleteWeek(new DateTimeOffset(2026, 11, 29, 22, 30, 0, TimeSpan.Zero));

        Assert.Equal("23–29 November 2026", week.Label);
        Assert.Equal(new DateTimeOffset(2026, 11, 22, 22, 0, 0, TimeSpan.Zero), week.Start);
    }

    [Fact]
    public void A_week_across_the_clock_change_is_an_hour_longer()
    {
        // Clocks go back on Sunday 25 October 2026; that week ends on Monday 26 October.
        var week = AthensTime.LastCompleteWeek(new DateTimeOffset(2026, 10, 28, 12, 0, 0, TimeSpan.Zero));

        Assert.Equal("19–25 October 2026", week.Label);
        Assert.Equal(TimeSpan.FromHours(169), week.End - week.Start);
    }

    [Theory]
    [InlineData("2026-11-26T10:00:00Z", "2026-12-03T10:00:00Z", "26 November – 3 December 2026")]
    [InlineData("2026-12-28T10:00:00Z", "2027-01-04T10:00:00Z", "28 December 2026 – 4 January 2027")]
    [InlineData("2026-08-14T10:00:00Z", "2026-08-14T12:00:00Z", "14 August 2026")]
    public void Labels_name_the_days_in_Greek_time(string start, string end, string label)
    {
        Assert.Equal(label, new SummaryPeriod(DateTimeOffset.Parse(start), DateTimeOffset.Parse(end)).Label);
    }

    [Fact]
    public void The_period_before_has_the_same_length()
    {
        var period = AthensTime.LastSevenDays(new DateTimeOffset(2026, 12, 3, 10, 0, 0, TimeSpan.Zero));

        Assert.Equal(period.Start, period.Before.End);
        Assert.Equal(period.End - period.Start, period.Before.End - period.Before.Start);
    }

    [Fact]
    public void Times_are_shown_in_Greek_time()
    {
        Assert.Equal("Thu 3 Dec 12:05", AthensTime.Format(new DateTimeOffset(2026, 12, 3, 10, 5, 0, TimeSpan.Zero)));
    }
}

public sealed class GreekPlacesTests
{
    [Theory]
    // The same points as in web/src/places.test.ts, so the summary and the map name fires alike.
    [InlineData(40.842, 26.174, "6 km south of Feres")]
    [InlineData(37.985, 23.73, "near Athens")]
    [InlineData(38.129, 23.525, "22 km northeast of Megara")]
    public void Fires_are_named_by_the_nearest_town(double lat, double lon, string expected)
    {
        Assert.Equal(expected, GreekPlaces.Nearest(lat, lon).Describe());
    }

    [Theory]
    [InlineData(0, "north")]
    [InlineData(22.4, "north")]
    [InlineData(22.5, "northeast")]
    [InlineData(225, "southwest")]
    [InlineData(359, "north")]
    [InlineData(-90, "west")]
    public void Bearings_become_compass_words(double degrees, string word)
    {
        Assert.Equal(word, GreekPlaces.DirectionWord(degrees));
    }

    [Fact]
    public void Distances_are_great_circle_kilometres()
    {
        // Athens to Thessaloniki is about 300 km in a straight line.
        Assert.InRange(GreekPlaces.DistanceKm(37.984, 23.728, 40.64, 22.944), 295, 305);
    }
}
