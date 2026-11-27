using System.Runtime.InteropServices;
using System.Text.Json;
using Windows.Media.Control;

internal class Program
{
    private const byte VK_MEDIA_NEXT_TRACK = 0xB0;
    private const byte VK_MEDIA_PREV_TRACK = 0xB1;
    private const byte VK_MEDIA_PLAY_PAUSE = 0xB3;

    private const uint KEYEVENTF_KEYUP = 0x0002;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern void keybd_event(
        byte bVk,
        byte bScan,
        uint dwFlags,
        UIntPtr dwExtraInfo
    );

    private static async Task Main()
    {
        string? input;

        while ((input = await Console.In.ReadLineAsync()) != null)
        {
            try
            {
                using var document = JsonDocument.Parse(input);
                var root = document.RootElement;

                if (!root.TryGetProperty("command", out var commandElement))
                {
                    WriteResult(false, "Missing command");
                    continue;
                }

                string? command = commandElement.GetString();

                switch (command)
                {
                    case "playPause":
                        SendMediaKey(VK_MEDIA_PLAY_PAUSE);
                        WriteResult(true, "Play/Pause media key dispatched");
                        break;

                    case "next":
                        SendMediaKey(VK_MEDIA_NEXT_TRACK);
                        WriteResult(true, "Next media key dispatched");
                        break;

                    case "previous":
                        SendMediaKey(VK_MEDIA_PREV_TRACK);
                        WriteResult(true, "Previous media key dispatched");
                        break;

                    case "seek":
                        {
                            var result = await SeekAsync(root);
                            WriteResult(result.Success, result.Message);
                            break;
                        }

                    default:
                        WriteResult(false, "Unknown command");
                        break;
                }
            }
            catch (Exception ex)
            {
                WriteResult(false, ex.Message);
            }
        }
    }

    private static void SendMediaKey(byte key)
    {
        keybd_event(key, 0, 0, UIntPtr.Zero);

        Thread.Sleep(20);

        keybd_event(
            key,
            0,
            KEYEVENTF_KEYUP,
            UIntPtr.Zero
        );
    }

    private static async Task<(bool Success, string Message)> SeekAsync(
        JsonElement root
    )
    {
        if (!root.TryGetProperty("positionMs", out var positionElement))
        {
            return (false, "Missing positionMs");
        }

        double positionMs = positionElement.GetDouble();

        if (!double.IsFinite(positionMs) || positionMs < 0)
        {
            return (false, "Invalid position");
        }

        var manager =
            await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();

        var session = manager.GetCurrentSession();

        if (session == null)
        {
            return (false, "No active media session");
        }

        var timeline = session.GetTimelineProperties();

        long requestedTicks =
            (long)(positionMs * TimeSpan.TicksPerMillisecond);

        if (timeline.EndTime.Ticks > 0)
        {
            requestedTicks = Math.Min(
                requestedTicks,
                timeline.EndTime.Ticks
            );
        }

        requestedTicks = Math.Max(
            requestedTicks,
            timeline.StartTime.Ticks
        );

        bool success =
            await session.TryChangePlaybackPositionAsync(requestedTicks);

        return success
            ? (true, "Seek successful")
            : (false, "This player does not support seeking");
    }

    private static void WriteResult(bool success, string message)
    {
        Console.WriteLine(JsonSerializer.Serialize(new
        {
            ok = success,
            message
        }));

        Console.Out.Flush();
    }
}