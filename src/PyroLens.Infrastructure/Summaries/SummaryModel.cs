using System.ClientModel;
using System.ClientModel.Primitives;
using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Options;
using OpenAI;
using OpenAI.Chat;
using PyroLens.Core.Summaries;

namespace PyroLens.Infrastructure.Summaries;

/// <summary>
/// The language model that writes the summaries. Any service with an OpenAI-style chat completions API works: the
/// default is Groq's free tier (no card needed); for OpenAI itself set <c>Llm__BaseUrl=https://api.openai.com/v1</c>
/// and a model such as <c>gpt-4.1-mini</c>. Without <c>Llm__ApiKey</c> the feature is off.
/// </summary>
public sealed class LlmOptions
{
    public const string Section = "Llm";
    public const string GroqBaseUrl = "https://api.groq.com/openai/v1";

    [Required, Url]
    public string BaseUrl { get; set; } = GroqBaseUrl;

    [Required]
    public string Model { get; set; } = "openai/gpt-oss-120b";

    /// <summary>A secret: set it as an environment variable, never in a file in the repository.</summary>
    public string? ApiKey { get; set; }

    /// <summary>"low", "medium" or "high" for reasoning models; empty for models that do not take it.</summary>
    public string? ReasoningEffort { get; set; } = "low";

    /// <summary>Reasoning and answer together. A summary is about 500 tokens; the rest is room for the reasoning.</summary>
    [Range(256, 32_000)]
    public int MaxOutputTokens { get; set; } = 2500;

    public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(60);

    /// <summary>Write each Monday–Sunday week's summary by itself once the week is over.</summary>
    public bool Weekly { get; set; } = true;

    /// <summary>How often the website looks whether last week's summary is due.</summary>
    public TimeSpan CheckEvery { get; set; } = TimeSpan.FromHours(1);

    public bool Enabled => !string.IsNullOrWhiteSpace(ApiKey);
}

public enum TurnRole
{
    System,
    User,
    Assistant,
}

public sealed record ChatTurn(TurnRole Role, string Text);

/// <param name="Text">The answer: JSON in the shape of <see cref="SummaryPrompt.Schema"/>, if the model kept to it.</param>
/// <param name="Model">The model that answered, as the service names it.</param>
/// <param name="CutOff">The answer ran into the output limit and is incomplete.</param>
public sealed record ModelAnswer(string Text, string Model, int InputTokens, int OutputTokens, bool CutOff);

/// <summary>Asks the model for a summary. An interface so the tests can answer without calling a real service.</summary>
public interface ISummaryModel
{
    Task<ModelAnswer> AskAsync(IReadOnlyList<ChatTurn> conversation, CancellationToken ct);
}

/// <summary>
/// Calls a chat completions API with the official OpenAI .NET SDK. The answer must follow
/// <see cref="SummaryPrompt.Schema"/>: <c>response_format</c> is <c>json_schema</c> with <c>strict: true</c>, so the
/// service constrains the model to that shape instead of hoping it complies.
/// </summary>
public sealed class OpenAiCompatibleModel(HttpClient http, IOptions<LlmOptions> options) : ISummaryModel
{
    public async Task<ModelAnswer> AskAsync(IReadOnlyList<ChatTurn> conversation, CancellationToken ct)
    {
        var o = options.Value;
        if (!o.Enabled)
        {
            throw new InvalidOperationException("Summaries are off: Llm__ApiKey is not set.");
        }

        // The SDK sends its requests through the HttpClient from IHttpClientFactory, so connections are pooled and the
        // tests can put a fake handler underneath. It retries 429 and 5xx answers itself, respecting Retry-After.
        var client = new ChatClient(o.Model, new ApiKeyCredential(o.ApiKey!), new OpenAIClientOptions
        {
            Endpoint = new Uri(o.BaseUrl),
            Transport = new HttpClientPipelineTransport(http),
            NetworkTimeout = o.Timeout,
        });

        var request = new ChatCompletionOptions
        {
            ResponseFormat = ChatResponseFormat.CreateJsonSchemaFormat(
                SummaryPrompt.SchemaName, BinaryData.FromString(SummaryPrompt.Schema), jsonSchemaIsStrict: true),
            MaxOutputTokenCount = o.MaxOutputTokens,
        };
        if (!string.IsNullOrWhiteSpace(o.ReasoningEffort))
        {
            // Marked experimental in the SDK (OPENAI001), but it is the plain reasoning_effort field of the API.
#pragma warning disable OPENAI001
            request.ReasoningEffortLevel = new ChatReasoningEffortLevel(o.ReasoningEffort);
#pragma warning restore OPENAI001
        }

        ChatCompletion completion = await client.CompleteChatAsync(conversation.Select(ToMessage), request, ct);

        // A model that refuses answers in Refusal instead of Content; an empty text then fails the checks.
        var text = completion.Content.Count > 0 ? completion.Content[0].Text ?? "" : "";
        return new ModelAnswer(
            text,
            string.IsNullOrEmpty(completion.Model) ? o.Model : completion.Model,
            completion.Usage?.InputTokenCount ?? 0,
            completion.Usage?.OutputTokenCount ?? 0,
            completion.FinishReason == ChatFinishReason.Length);
    }

    private static ChatMessage ToMessage(ChatTurn turn) => turn.Role switch
    {
        TurnRole.System => new SystemChatMessage(turn.Text),
        TurnRole.User => new UserChatMessage(turn.Text),
        TurnRole.Assistant => new AssistantChatMessage(turn.Text),
        _ => throw new ArgumentOutOfRangeException(nameof(turn), turn.Role, null),
    };
}
