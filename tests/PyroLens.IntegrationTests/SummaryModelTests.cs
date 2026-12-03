using System.ClientModel;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;
using PyroLens.Core.Summaries;
using PyroLens.Infrastructure.Summaries;

namespace PyroLens.IntegrationTests;

/// <summary>
/// The HTTP request the OpenAI SDK sends for us, caught by a fake handler: the right address, the key as a bearer token,
/// and an answer format of strict JSON in the summary's schema. No real model service is called.
/// </summary>
public sealed class SummaryModelTests
{
    private const string Completion = """
        {
          "id": "chatcmpl-1", "object": "chat.completion", "created": 1786000000, "model": "openai/gpt-oss-120b",
          "choices": [{ "index": 0, "finish_reason": "FINISH",
                        "message": { "role": "assistant", "content": "{\"headline\":\"A quiet week.\"}", "reasoning": "Thinking." } }],
          "usage": { "prompt_tokens": 812, "completion_tokens": 344, "total_tokens": 1156 }
        }
        """;

    [Fact]
    public async Task The_request_asks_for_strict_json_in_the_summary_schema()
    {
        var handler = new RecordingHandler(HttpStatusCode.OK, Completion.Replace("FINISH", "stop"));
        var model = Create(handler);

        var answer = await model.AskAsync(
            [new(TurnRole.System, "You write summaries."), new(TurnRole.User, """{"period":"10–16 August 2026"}""")], default);

        var request = Assert.Single(handler.Requests);
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal("https://api.groq.com/openai/v1/chat/completions", request.Uri);
        Assert.Equal("Bearer test-key", request.Authorization);

        using var body = JsonDocument.Parse(request.Body);
        var root = body.RootElement;
        Assert.Equal("openai/gpt-oss-120b", root.GetProperty("model").GetString());
        Assert.Equal("low", root.GetProperty("reasoning_effort").GetString());
        Assert.Equal(2500, root.GetProperty("max_completion_tokens").GetInt32());
        Assert.Equal(["system", "user"], root.GetProperty("messages").EnumerateArray().Select(m => m.GetProperty("role").GetString()));

        var format = root.GetProperty("response_format");
        Assert.Equal("json_schema", format.GetProperty("type").GetString());
        var schema = format.GetProperty("json_schema");
        Assert.Equal(SummaryPrompt.SchemaName, schema.GetProperty("name").GetString());
        Assert.True(schema.GetProperty("strict").GetBoolean());
        var sent = schema.GetProperty("schema");
        Assert.False(sent.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(6, sent.GetProperty("required").GetArrayLength());

        Assert.Equal("""{"headline":"A quiet week."}""", answer.Text);
        Assert.Equal("openai/gpt-oss-120b", answer.Model);
        Assert.Equal((812, 344, false), (answer.InputTokens, answer.OutputTokens, answer.CutOff));
    }

    [Fact]
    public async Task An_answer_that_hit_the_output_limit_is_marked_cut_off()
    {
        var model = Create(new RecordingHandler(HttpStatusCode.OK, Completion.Replace("FINISH", "length")));

        var answer = await model.AskAsync([new(TurnRole.User, "{}")], default);

        Assert.True(answer.CutOff);
    }

    [Fact]
    public async Task A_refused_key_is_an_error_and_is_not_retried()
    {
        var handler = new RecordingHandler(HttpStatusCode.Unauthorized, """{"error":{"message":"Invalid API Key","type":"invalid_request_error"}}""");
        var model = Create(handler);

        var error = await Assert.ThrowsAsync<ClientResultException>(() => model.AskAsync([new(TurnRole.User, "{}")], default));

        Assert.Equal(401, error.Status);
        Assert.Single(handler.Requests);
    }

    [Fact]
    public async Task Without_a_key_nothing_is_sent()
    {
        var handler = new RecordingHandler(HttpStatusCode.OK, Completion);
        var model = new OpenAiCompatibleModel(new HttpClient(handler), Options.Create(new LlmOptions()));

        await Assert.ThrowsAsync<InvalidOperationException>(() => model.AskAsync([new(TurnRole.User, "{}")], default));
        Assert.Empty(handler.Requests);
    }

    private static OpenAiCompatibleModel Create(RecordingHandler handler) =>
        new(new HttpClient(handler), Options.Create(new LlmOptions { ApiKey = "test-key" }));

    private sealed record SentRequest(HttpMethod Method, string Uri, string? Authorization, string Body);

    private sealed class RecordingHandler(HttpStatusCode status, string responseBody) : HttpMessageHandler
    {
        public List<SentRequest> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
            Requests.Add(new SentRequest(request.Method, request.RequestUri!.ToString(), request.Headers.Authorization?.ToString(), body));
            return new HttpResponseMessage(status) { Content = new StringContent(responseBody, Encoding.UTF8, "application/json") };
        }
    }
}
