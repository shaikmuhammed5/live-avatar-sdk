# Speaks a fixed test sentence with Windows System.Speech (offline) into <OutDir>/audio.wav and
# writes the raw VisemeReached events to <OutDir>/sapi-raw.json. Convert with sapi-to-azure.mjs.
param([Parameter(Mandatory = $true)][string]$OutDir)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$dir = (Resolve-Path $OutDir).Path
Add-Type -AssemblyName System.Speech
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Speech.Synthesis;
public static class SapiRecorder {
  public static string Run(string text, string wavPath) {
    var events = new List<string>();
    using (var synth = new SpeechSynthesizer()) {
      synth.Rate = 1;
      synth.SetOutputToWaveFile(wavPath);
      synth.VisemeReached += (s, e) => events.Add("{\"visemeId\":" + e.Viseme + ",\"audioOffset\":" + e.AudioPosition.Ticks + ",\"dur\":" + e.Duration.Ticks + "}");
      synth.Speak(text);
      synth.SetOutputToNull();
      return "{\"voice\":\"" + synth.Voice.Name + "\",\"events\":[" + string.Join(",", events) + "]}";
    }
  }
}
"@
$text = "Bob and Pam may bring maple bread to the big meeting. Five very vivid fans moved over for fresh coffee. Who knew the blue moon looked so smooth? Oh no, go home slowly. Please keep the green sheet, and father will park the car far away."
$json = [SapiRecorder]::Run($text, (Join-Path $dir "audio.wav"))
Set-Content -Path (Join-Path $dir "sapi-raw.json") -Value $json -Encoding ascii
Write-Output "wrote audio.wav and sapi-raw.json to $dir"
