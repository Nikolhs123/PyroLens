using System.Text.Json;

namespace PyroLens.Core.Summaries;

/// <summary>What the model wrote about one fire.</summary>
public sealed record FireNote(long FireId, string Summary);

/// <summary>A summary's text, in the shape of <see cref="SummaryPrompt.Schema"/>.</summary>
public sealed record SummaryText(
    string Headline,
    string Overview,
    IReadOnlyList<FireNote> Fires,
    string Response,
    IReadOnlyList<string> Watch,
    string? DataNote);

/// <summary>The checked answer, or what is wrong with it (in words the model can act on).</summary>
public sealed record SummaryCheck(SummaryText? Summary, IReadOnlyList<string> Problems);

/// <summary>
/// Checks the model's answer. Strict JSON schema mode already guarantees the shape; this checks what a schema cannot:
/// sensible lengths, how many items, and that every fire it writes about is one of the fires it was given. A model can
/// make up a number as easily as a sentence, and a summary about fire #999 would send a dispatcher to nothing.
/// </summary>
public static class SummaryRules
{
    public const int MaxHeadline = 160;
    public const int MaxParagraph = 1000;
    public const int MaxFires = 5;
    public const int MaxFireNote = 400;
    public const int MaxWatch = 3;
    public const int MaxWatchItem = 200;
    public const int MaxDataNote = 300;

    private static readonly HashSet<string> Fields = ["headline", "overview", "fires", "response", "watch", "dataNote"];

    public static SummaryCheck Check(string? answer, IReadOnlyCollection<long> fireIds)
    {
        if (string.IsNullOrWhiteSpace(answer))
        {
            return Failed("The answer was empty.");
        }

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(answer);
        }
        catch (JsonException)
        {
            return Failed("The answer is not valid JSON.");
        }

        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return Failed("The answer must be one JSON object.");
            }

            var problems = new List<string>();
            foreach (var property in root.EnumerateObject().Where(p => !Fields.Contains(p.Name)))
            {
                problems.Add($"\"{property.Name}\" is not one of the fields.");
            }

            var headline = RequiredText(root, "headline", MaxHeadline, problems);
            var overview = RequiredText(root, "overview", MaxParagraph, problems);
            var response = RequiredText(root, "response", MaxParagraph, problems);
            var fires = FireNotes(root, fireIds, problems);
            var watch = WatchPoints(root, problems);
            var dataNote = OptionalText(root, "dataNote", MaxDataNote, problems);

            return problems.Count == 0
                ? new SummaryCheck(new SummaryText(headline!, overview!, fires, response!, watch, dataNote), [])
                : new SummaryCheck(null, problems);
        }
    }

    /// <summary>A week with nothing in it is written without a model: there is nothing to put into words.</summary>
    public static SummaryText Quiet(WeeklyFacts facts) => new(
        "A quiet week: no fires seen, nothing reported.",
        $"Satellites saw no fires in Greece in {facts.Period}, and nobody sent a report.",
        [],
        "No units were sent and no airspace was reserved.",
        [],
        facts.Fires.IndustrialPixels > 0
            ? $"{facts.Fires.IndustrialPixels} satellite pixels at known industrial heat sources were left out."
            : null);

    private static SummaryCheck Failed(string problem) => new(null, [problem]);

    private static string? RequiredText(JsonElement root, string name, int max, List<string> problems)
    {
        if (!root.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String)
        {
            problems.Add($"\"{name}\" must be a string.");
            return null;
        }

        var text = value.GetString()!.Trim();
        if (text.Length == 0)
        {
            problems.Add($"\"{name}\" is empty.");
        }
        else if (text.Length > max)
        {
            problems.Add($"\"{name}\" has {text.Length} characters; keep it under {max}.");
        }

        return text;
    }

    private static string? OptionalText(JsonElement root, string name, int max, List<string> problems)
    {
        if (!root.TryGetProperty(name, out var value))
        {
            problems.Add($"\"{name}\" is missing; use null when there is nothing to say.");
            return null;
        }

        if (value.ValueKind == JsonValueKind.Null)
        {
            return null;
        }

        if (value.ValueKind != JsonValueKind.String)
        {
            problems.Add($"\"{name}\" must be a string or null.");
            return null;
        }

        var text = value.GetString()!.Trim();
        if (text.Length > max)
        {
            problems.Add($"\"{name}\" has {text.Length} characters; keep it under {max}.");
        }

        return text.Length == 0 ? null : text;
    }

    private static List<FireNote> FireNotes(JsonElement root, IReadOnlyCollection<long> fireIds, List<string> problems)
    {
        var notes = new List<FireNote>();
        if (!root.TryGetProperty("fires", out var fires) || fires.ValueKind != JsonValueKind.Array)
        {
            problems.Add("\"fires\" must be an array.");
            return notes;
        }

        if (fires.GetArrayLength() > MaxFires)
        {
            problems.Add($"\"fires\" has {fires.GetArrayLength()} entries; at most {MaxFires}.");
        }

        var known = fireIds.ToHashSet();
        foreach (var item in fires.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object
                || !item.TryGetProperty("fireId", out var idValue) || !idValue.TryGetInt64(out var id)
                || !item.TryGetProperty("summary", out var summaryValue) || summaryValue.ValueKind != JsonValueKind.String)
            {
                problems.Add("Each entry in \"fires\" needs a whole-number \"fireId\" and a \"summary\" string.");
                continue;
            }

            var summary = summaryValue.GetString()!.Trim();
            if (!known.Contains(id))
            {
                problems.Add(known.Count == 0
                    ? $"fireId {id} is not in the facts; there are no top fires, so \"fires\" must be empty."
                    : $"fireId {id} is not in the facts; use only these ids: {string.Join(", ", fireIds)}.");
            }
            else if (notes.Any(n => n.FireId == id))
            {
                problems.Add($"fireId {id} appears twice in \"fires\".");
            }
            else if (summary.Length == 0)
            {
                problems.Add($"The summary for fire {id} is empty.");
            }
            else if (summary.Length > MaxFireNote)
            {
                problems.Add($"The summary for fire {id} has {summary.Length} characters; keep it under {MaxFireNote}.");
            }

            notes.Add(new FireNote(id, summary));
        }

        return notes;
    }

    private static List<string> WatchPoints(JsonElement root, List<string> problems)
    {
        var points = new List<string>();
        if (!root.TryGetProperty("watch", out var watch) || watch.ValueKind != JsonValueKind.Array)
        {
            problems.Add("\"watch\" must be an array of strings.");
            return points;
        }

        if (watch.GetArrayLength() > MaxWatch)
        {
            problems.Add($"\"watch\" has {watch.GetArrayLength()} points; at most {MaxWatch}.");
        }

        foreach (var item in watch.EnumerateArray())
        {
            var text = item.ValueKind == JsonValueKind.String ? item.GetString()!.Trim() : "";
            if (text.Length == 0)
            {
                problems.Add("Each point in \"watch\" must be a non-empty string.");
            }
            else if (text.Length > MaxWatchItem)
            {
                problems.Add($"A point in \"watch\" has {text.Length} characters; keep each under {MaxWatchItem}.");
            }
            else
            {
                points.Add(text);
            }
        }

        return points;
    }
}
