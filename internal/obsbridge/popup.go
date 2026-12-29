package obsbridge

import (
	"github.com/andreykaipov/goobs"
	"github.com/andreykaipov/goobs/api/requests/inputs"
)

// popupName is the temporary source ShowPopup adds. The widget's own source is not touched.
const popupName = "Widget Stats v2 - Results"

// ShowPopup puts a page over the whole scene that is live now. HidePopup takes it away.
func (b *Bridge) ShowPopup(url string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	client, _, err := b.ensureClient()
	if err != nil {
		return err
	}
	scenes, err := client.Scenes.GetSceneList()
	if err != nil {
		// The connection may have died while idle (OBS restarted): try once more.
		b.dropClient(err)
		if client, _, err = b.ensureClient(); err != nil {
			return err
		}
		if scenes, err = client.Scenes.GetSceneList(); err != nil {
			b.dropClient(err)
			return err
		}
	}
	width, height := 1920.0, 1080.0
	if v, err := client.Config.GetVideoSettings(); err == nil && v.BaseWidth > 0 {
		width, height = v.BaseWidth, v.BaseHeight
	}
	removePopup(client)
	_, err = client.Inputs.CreateInput(inputs.NewCreateInputParams().
		WithSceneName(scenes.CurrentProgramSceneName).
		WithInputName(popupName).
		WithInputKind("browser_source").
		WithSceneItemEnabled(true).
		WithInputSettings(map[string]any{
			"url": url, "width": int(width), "height": int(height), "css": "", "fps": 30,
		}))
	return err
}

// HidePopup removes the temporary source; it is fine if there is none.
func (b *Bridge) HidePopup() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if client, _, err := b.ensureClient(); err == nil {
		removePopup(client)
	}
}

func removePopup(client *goobs.Client) {
	list, err := client.Inputs.GetInputList()
	if err != nil {
		return
	}
	for _, in := range list.Inputs {
		if in.InputName == popupName {
			_, _ = client.Inputs.RemoveInput(inputs.NewRemoveInputParams().WithInputName(popupName))
			return
		}
	}
}
